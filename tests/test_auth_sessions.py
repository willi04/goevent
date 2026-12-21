"""Sessions serveur : connexion, refresh opaque en cookie, révocation, refus des anciens transports (lot 3b)."""
import random
from datetime import datetime, timedelta
from unittest import mock

from jose import jwt

import main
from core.config import settings
from core.database import SessionLocal
from core.limiter import limiter
from models.user import User
from models.auth_session import AuthSession, AuthRefreshToken, AuthRevocation
from helpers import (ORIGIN, CK, PIN, H_COOKIE, client, phone, mkuser, login, connect, refresh, bearer, claims,
                     legacy_refresh, legacy_access, q, sess, logs)


# ── lot 3b : cookie seulement ─────────────────────────────────────────
def test_login_cookie_et_sid():
    c, u = client(), mkuser()
    r = login(c, u)
    assert r.status_code == 200, r.text
    d = r.json()
    assert "refresh_token" not in d and r.cookies.get(CK)
    s = sess(claims(d["access_token"])["sid"])
    assert s.mode == "cookie" and s.user_id == u.id and s.role == "fan"
    assert c.get("/auth/me", headers=bearer(d["access_token"])).json()["id"] == u.id


def test_login_et_inscription_sans_entete_cookie_refuses():
    c, u = client(), mkuser()
    r = c.post("/auth/login", json={"phone_number": u.phone_number, "pin_code": "000000"}, headers={"Origin": ORIGIN})
    assert r.status_code == 400 and "rechargez" in r.text           # refusé avant le contrôle du PIN
    db = SessionLocal(); assert not (db.get(User, u.id).failed_login_attempts or 0); db.close()
    ph = phone()
    r = c.post("/auth/register", json={"phone_number": ph, "full_name": "Orga Neuve", "pin_code": PIN,
                                       "role": "organizer"}, headers={"Origin": ORIGIN})
    assert r.status_code == 400 and not q(User, phone_number=ph)    # aucun compte créé
    assert not q(AuthSession, user_id=u.id)


def test_register_ouvre_session():
    c = client()
    r = c.post("/auth/register", json={"phone_number": phone(), "full_name": "Orga Neuve", "pin_code": PIN,
                                       "role": "organizer"}, headers=H_COOKIE)
    assert r.status_code == 200, r.text
    assert claims(r.json()["access_token"]).get("sid") and "refresh_token" not in r.json()
    assert refresh(c, r.cookies.get(CK)).status_code == 200


def test_refresh_inconnu_401():
    c = client()
    assert refresh(c, "nimportequoi").status_code == 401
    assert c.post("/auth/refresh").status_code == 401


def test_jeton_dans_le_corps_refuse_meme_valide():
    c, u = client(), mkuser()
    d = connect(c, u)
    assert client().post("/auth/refresh", json={"refresh_token": d["rt"]}).status_code == 401
    assert c.post("/auth/refresh", json={"refresh_token": d["rt"]}, headers=H_COOKIE).status_code == 401
    assert refresh(c, d["rt"]).status_code == 200                    # le cookie, lui, fonctionne


def test_anciens_jetons_refuses():
    c, u = client(), mkuser("organizer")
    assert c.get("/auth/me", headers=bearer(legacy_access(u))).status_code == 401     # sans sid
    rt = legacy_refresh(u, iat=datetime.utcnow() - timedelta(days=1))
    assert client().post("/auth/refresh", json={"refresh_token": rt}).status_code == 401
    assert refresh(c, rt).status_code == 401
    assert not q(AuthSession, user_id=u.id)


def test_ancienne_session_corps_refusee():
    from core import auth_sessions
    c, u = client(), mkuser()
    db = SessionLocal()
    s, tok = auth_sessions.open_session(db, db.get(User, u.id), None, "body")
    sid = s.id; db.close()
    assert refresh(c, tok).status_code == 401
    assert sess(sid).revoked_at is None                               # refus sans effet de bord


# ── révocations ───────────────────────────────────────────────────────
def test_changement_pin_ferme_les_autres_garde_la_courante():
    c, u = client(), mkuser("organizer")
    a, b = connect(c, u), connect(c, u)
    r = c.put("/auth/pin", json={"old_pin": PIN, "new_pin": "730519"}, headers=bearer(a["access_token"]))
    assert r.status_code == 200
    assert c.get("/auth/me", headers=bearer(a["access_token"])).status_code == 200
    assert refresh(c, a["rt"]).status_code == 200
    assert c.get("/auth/me", headers=bearer(b["access_token"])).status_code == 401          # immédiat
    assert refresh(c, b["rt"]).status_code == 401
    assert sess(claims(b["access_token"])["sid"]).revoked_reason == "pin_changed"
    assert logs(u.id, "sessions_revoked")


def test_reset_pin_ferme_tout():
    from models.user import PasswordReset
    c = client()
    email = "u%d@test.cf" % random.randint(0, 10**9)
    u = mkuser(email=email)
    a = connect(c, u)
    db = SessionLocal(); db.add(PasswordReset(email=email, code="ABCDEF")); db.commit(); db.close()
    r = c.post("/auth/reset-password", json={"email": email, "code": "ABCDEF", "new_password": "610284"})
    assert r.status_code == 200, r.text
    assert c.get("/auth/me", headers=bearer(a["access_token"])).status_code == 401
    assert refresh(c, a["rt"]).status_code == 401


def test_admin_reset_pin_et_desactivation_staff():
    c = client()
    admin = mkuser("admin")
    staff = mkuser("staff", staff_function="commercial")
    adm = connect(c, admin)
    st = connect(c, staff)
    r = c.post("/admin/staff/%d/reset-pin" % staff.id, headers=bearer(adm["access_token"]))
    assert r.status_code == 200, r.text
    assert refresh(c, st["rt"]).status_code == 401
    assert c.get("/auth/me", headers=bearer(st["access_token"])).status_code == 401
    # désactivation puis réactivation : les anciennes sessions ne reviennent pas
    staff2 = mkuser("staff", staff_function="cm")
    st2 = connect(c, staff2)
    assert c.delete("/admin/staff/%d" % staff2.id, headers=bearer(adm["access_token"])).status_code == 200
    db = SessionLocal(); x = db.get(User, staff2.id); x.is_active = True; db.commit(); db.close()
    assert refresh(c, st2["rt"]).status_code == 401


def test_admin_desactive_utilisateur():
    c = client()
    admin, fan = mkuser("admin"), mkuser()
    adm, f = connect(c, admin), connect(c, fan)
    assert c.put("/admin/users/%d" % fan.id, json={"is_active": False}, headers=bearer(adm["access_token"])).status_code == 200
    db = SessionLocal(); x = db.get(User, fan.id); x.is_active = True; db.commit(); db.close()
    assert refresh(c, f["rt"]).status_code == 401


def test_role_change_refuse_session():
    c, u = client(), mkuser()
    d = connect(c, u)
    db = SessionLocal(); x = db.get(User, u.id); x.role = "organizer"; db.commit(); db.close()
    assert c.get("/auth/me", headers=bearer(d["access_token"])).status_code == 401
    assert refresh(c, d["rt"]).status_code == 401


def test_agent_supprime_cascade():
    """Organisateur qui retire un agent sans historique : DELETE users → sessions en cascade (pas de 500)."""
    from models.event import Event
    c = client()
    orga = mkuser("organizer", org_name="Org X")
    db = SessionLocal()
    ev = Event(title="Ev test", organizer_id=orga.id, event_date=datetime.utcnow() + timedelta(days=3),
               location="Bangui", price=0, total_seats=10, is_active=True)
    db.add(ev); db.commit(); db.refresh(ev); evid = ev.id; db.close()
    o = connect(c, orga)
    ph = phone()
    r = c.post("/organizer/create-agent", json={"full_name": "Agent Un", "phone_number": ph, "pin_code": PIN, "event_id": evid},
               headers=bearer(o["access_token"]))
    assert r.status_code == 200, r.text
    agent = q(User, phone_number=ph)[0]
    a = connect(c, agent)
    r = c.delete("/organizer/agents/%d" % agent.id, headers=bearer(o["access_token"]))
    assert r.status_code == 200, r.text
    assert not q(User, id=agent.id) and not q(AuthSession, user_id=agent.id)
    assert refresh(c, a["rt"]).status_code == 401


# ── logout ────────────────────────────────────────────────────────────
def test_logout_cookie_idempotent():
    c, u = client(), mkuser()
    d = connect(c, u)
    r = c.post("/auth/logout", headers={"Origin": ORIGIN})
    assert r.status_code == 200
    assert refresh(c, d["rt"]).status_code == 401
    assert c.get("/auth/me", headers=bearer(d["access_token"])).status_code == 401
    assert logs(u.id, "logout")
    assert c.post("/auth/logout", headers={"Origin": ORIGIN}).status_code == 200    # idempotent
    assert client().post("/auth/logout").status_code == 200
    # un jeton dans le corps n'est plus lu (ne ferme rien)
    e = connect(client(), u)
    assert client().post("/auth/logout", json={"refresh_token": e["rt"]}).status_code == 200
    assert refresh(client(), e["rt"]).status_code == 200


def test_logout_par_jeton_acces():
    c, u = client(), mkuser()
    d = connect(c, u)
    assert client().post("/auth/logout", headers=bearer(d["access_token"])).status_code == 200   # sans cookie
    assert c.get("/auth/me", headers=bearer(d["access_token"])).status_code == 401


# ── mode cookie (prêt pour le front lot 2) ───────────────────────────
def _cookie(r):
    return r.cookies.get(CK)


def test_login_cookie_attributs():
    c, u = client(), mkuser("admin")
    r = login(c, u, cookie=True)
    assert r.status_code == 200, r.text
    assert "refresh_token" not in r.json()
    sc = r.headers["set-cookie"]
    for attr in ("HttpOnly", "Secure", "SameSite=strict", "Path=/auth", "Max-Age="):
        assert attr.lower() in sc.lower(), sc
    assert sc.startswith(CK + "=")
    s = sess(claims(r.json()["access_token"])["sid"])
    assert s.mode == "cookie" and (s.absolute_expires_at - s.created_at) <= timedelta(hours=12, seconds=5)


def test_cookie_rotation_grace_et_reutilisation():
    c, u = client(), mkuser("organizer")
    r = login(c, u, cookie=True)
    t0 = _cookie(r)
    h = {"Origin": ORIGIN, "X-GoEvent-Auth": "cookie"}
    r1 = c.post("/auth/refresh", headers=h)
    assert r1.status_code == 200, r1.text
    t1 = _cookie(r1)
    assert t1 and t1 != t0
    # réponse perdue : l'ancien jeton revient dans la fenêtre de grâce → nouvel enfant, t1 invalidé
    c.cookies.clear(); c.cookies.set(CK, t0, domain="testserver.local", path="/auth")
    r2 = c.post("/auth/refresh", headers=h)
    assert r2.status_code == 200, r2.text
    t2 = _cookie(r2)
    assert t2 not in (t0, t1)
    sid = claims(r2.json()["access_token"])["sid"]
    # t1 (successeur jamais utilisé) est mort, dans la grâce il redonne un enfant mais pas de doublon vivant
    # réutilisation hors grâce : on vieillit t0
    db = SessionLocal()
    row = db.get(AuthRefreshToken, __import__("core.auth_sessions", fromlist=["x"]).token_hash(t0))
    row.used_at = datetime.utcnow() - timedelta(seconds=120); db.commit(); db.close()
    c.cookies.clear(); c.cookies.set(CK, t0, domain="testserver.local", path="/auth")
    r3 = c.post("/auth/refresh", headers=h)
    assert r3.status_code == 401
    assert 'max-age=0' in r3.headers.get("set-cookie", "").lower() or 'expires=' in r3.headers.get("set-cookie", "").lower()
    assert sess(sid).revoked_reason == "refresh_reuse"
    assert logs(u.id, "refresh_reuse_detected")
    # toute la famille est morte, y compris le dernier jeton
    c.cookies.clear(); c.cookies.set(CK, t2, domain="testserver.local", path="/auth")
    assert c.post("/auth/refresh", headers=h).status_code == 401
    assert c.get("/auth/me", headers=bearer(r2.json()["access_token"])).status_code == 401


def test_cookie_csrf():
    c, u = client(), mkuser()
    login(c, u, cookie=True)
    assert c.post("/auth/refresh").status_code == 403                                     # ni Origin ni en-tête
    assert c.post("/auth/refresh", headers={"Origin": "https://evil.example", "X-GoEvent-Auth": "cookie"}).status_code == 403
    assert c.post("/auth/refresh", headers={"Origin": "https://autre.goevent.africa", "X-GoEvent-Auth": "cookie"}).status_code == 403
    assert c.post("/auth/refresh", headers={"Origin": ORIGIN}).status_code == 403           # en-tête manquant
    assert c.post("/auth/refresh", headers={"Origin": "https://www.goevent.africa", "X-GoEvent-Auth": "cookie"}).status_code == 200
    assert login(client(), u, cookie=True, origin="https://evil.example").status_code == 403
    assert login(client(), u, cookie=True, origin=None).status_code == 403
    assert c.post("/auth/logout").status_code == 403                                      # cookie sans Origin


def test_jeton_cookie_presente_dans_le_corps_refuse():
    c, u = client(), mkuser()
    t = _cookie(login(c, u, cookie=True))
    assert client().post("/auth/refresh", json={"refresh_token": t}).status_code == 401


def test_logout_cookie():
    c, u = client(), mkuser()
    login(c, u, cookie=True)
    r = c.post("/auth/logout", headers={"Origin": ORIGIN, "X-GoEvent-Auth": "cookie"})
    assert r.status_code == 200 and "max-age=0" in r.headers["set-cookie"].lower()
    c2 = client()  # même jeton rejoué
    assert c.post("/auth/refresh", headers={"Origin": ORIGIN, "X-GoEvent-Auth": "cookie"}).status_code == 401


def test_session_expiree_staff_12h():
    c, u = client(), mkuser("staff", staff_function="envoi")
    d = connect(c, u)
    db = SessionLocal(); s = db.get(AuthSession, claims(d["access_token"])["sid"])
    s.absolute_expires_at = datetime.utcnow() - timedelta(seconds=1); db.commit(); db.close()
    assert c.get("/auth/me", headers=bearer(d["access_token"])).status_code == 401
    assert refresh(c, d["rt"]).status_code == 401


def test_inactivite_expiree():
    c, u = client(), mkuser()
    d = connect(c, u)
    db = SessionLocal(); s = db.get(AuthSession, claims(d["access_token"])["sid"])
    s.idle_expires_at = datetime.utcnow() - timedelta(seconds=1); db.commit(); db.close()
    assert refresh(c, d["rt"]).status_code == 401


# ── API sessions ──────────────────────────────────────────────────────
def test_mes_sessions_et_autres_appareils():
    c, u = client(), mkuser("organizer")
    a, b, _ = connect(c, u), connect(c, u), connect(c, u)
    lst = c.get("/auth/sessions", headers=bearer(a["access_token"])).json()
    assert len(lst) == 3 and sum(1 for x in lst if x["current"]) == 1
    r = c.post("/auth/sessions/revoke-others", headers=bearer(a["access_token"]))
    assert r.json()["revoked"] == 2
    assert c.get("/auth/me", headers=bearer(b["access_token"])).status_code == 401
    assert len(c.get("/auth/sessions", headers=bearer(a["access_token"])).json()) == 1


def test_admin_sessions():
    c = client()
    admin, staff, fan = mkuser("admin"), mkuser("staff", staff_function="commercial"), mkuser()
    adm = connect(c, admin)
    s1, s2 = connect(c, staff), connect(c, staff)
    H = bearer(adm["access_token"])
    lst = c.get("/admin/users/%d/sessions" % staff.id, headers=H).json()
    assert len(lst) == 2
    sid1 = claims(s1["access_token"])["sid"]
    assert c.delete("/admin/users/%d/sessions/%s" % (staff.id, sid1), headers=H).status_code == 200
    assert c.get("/auth/me", headers=bearer(s1["access_token"])).status_code == 401
    assert c.get("/auth/me", headers=bearer(s2["access_token"])).status_code == 200
    assert c.delete("/admin/users/%d/sessions/%s" % (fan.id, claims(s2["access_token"])["sid"]), headers=H).status_code == 404
    assert c.delete("/admin/users/%d/sessions/nope" % staff.id, headers=H).status_code == 404
    assert c.get("/admin/users/999999/sessions", headers=H).status_code == 404
    assert c.post("/admin/users/%d/sessions/revoke-all" % staff.id, headers=H).json()["revoked"] == 1
    assert c.get("/auth/me", headers=bearer(s2["access_token"])).status_code == 401
    assert logs(admin.id, "sessions_revoked_by_admin") and logs(admin.id, "session_revoked_by_admin")
    # non-admin
    f = connect(c, fan)
    st = login(c, mkuser("staff", staff_function="commercial")).json()
    assert c.get("/admin/users/%d/sessions" % staff.id, headers=bearer(f["access_token"])).status_code == 403
    assert c.get("/admin/users/%d/sessions" % staff.id, headers=bearer(st["access_token"])).status_code == 403


def test_admin_revoke_all_sur_soi_garde_la_courante():
    c, admin = client(), mkuser("admin")
    a, b = connect(c, admin), connect(c, admin)
    r = c.post("/admin/users/%d/sessions/revoke-all" % admin.id, headers=bearer(a["access_token"]))
    assert r.json()["revoked"] == 1
    assert c.get("/auth/me", headers=bearer(a["access_token"])).status_code == 200
    assert c.get("/auth/me", headers=bearer(b["access_token"])).status_code == 401


# ── plus d'heuristique IP ─────────────────────────────────────────────
def test_plus_de_controle_ip():
    c, u = client(), mkuser()
    d = connect(c, u)
    for ip in ("1.1.1.1", "2.2.2.2", "3.3.3.3"):
        assert c.get("/auth/me", headers={**bearer(d["access_token"]), "X-Forwarded-For": ip}).status_code == 200
    assert not logs(u.id, "ip_change")


def test_optional_user_session_revoquee():
    from core.security import get_optional_user
    from fastapi.security import HTTPAuthorizationCredentials
    c, u = client(), mkuser()
    d = connect(c, u)
    db = SessionLocal()
    cred = HTTPAuthorizationCredentials(scheme="Bearer", credentials=d["access_token"])
    assert get_optional_user(cred, db).id == u.id
    c.post("/auth/logout", headers={"Origin": ORIGIN})
    db.expire_all()
    assert get_optional_user(cred, db) is None
    db.close()


# ── limites de requêtes conservées ────────────────────────────────────
def test_limite_refresh_par_session():
    limiter.enabled = True
    try:
        limiter.reset()
    except Exception:
        pass
    c, u = client(), mkuser()
    limiter.enabled = False
    d = connect(c, u)
    limiter.enabled = True
    codes = [refresh(c, d["rt"]).status_code for _ in range(32)]
    assert codes[:30] == [200] * 30 and 429 in codes[30:]


def test_sentry_filtre_logout_et_cookie():
    ev = {"request": {"url": "https://api.goevent.africa/auth/logout", "data": '{"refresh_token":"x"}',
                      "headers": {"cookie": "__Secure-ge_rt=abc", "authorization": "Bearer y", "user-agent": "z"}}}
    out = main._sentry_before_send(ev, None)
    assert out["request"]["data"].startswith("[FILTERED")
    assert set(out["request"]["headers"]) == {"user-agent"}
