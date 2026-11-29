"""Sessions serveur : connexion, refresh opaque, cookie, révocation, jetons hérités."""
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
from helpers import (ORIGIN, CK, PIN, client, phone, mkuser, login, bearer, claims, legacy_refresh,
                     legacy_access, q, sess, logs)


# ── mode corps (front actuel) ─────────────────────────────────────────
def test_login_body_opaque_et_sid():
    c, u = client(), mkuser()
    r = login(c, u)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["refresh_token"].count(".") == 0 and len(d["refresh_token"]) >= 40
    sid = claims(d["access_token"])["sid"]
    s = sess(sid)
    assert s.mode == "body" and s.user_id == u.id and s.role == "fan"
    assert (s.absolute_expires_at - s.created_at) <= timedelta(days=7, seconds=5)
    assert "set-cookie" not in r.headers
    assert c.get("/auth/me", headers=bearer(d["access_token"])).json()["id"] == u.id


def test_refresh_body_sans_rotation():
    c, u = client(), mkuser()
    d = login(c, u).json()
    for _ in range(3):
        r = c.post("/auth/refresh", json={"refresh_token": d["refresh_token"]})
        assert r.status_code == 200, r.text
        assert claims(r.json()["access_token"])["sid"] == claims(d["access_token"])["sid"]
        assert "refresh_token" not in r.json()


def test_register_ouvre_session():
    c = client()
    r = c.post("/auth/register", json={"phone_number": phone(), "full_name": "Orga Neuve", "pin_code": PIN,
                                       "role": "organizer"})
    assert r.status_code == 200, r.text
    assert claims(r.json()["access_token"]).get("sid")
    assert c.post("/auth/refresh", json={"refresh_token": r.json()["refresh_token"]}).status_code == 200


def test_refresh_inconnu_401():
    c = client()
    assert c.post("/auth/refresh", json={"refresh_token": "nimportequoi"}).status_code == 401
    assert c.post("/auth/refresh").status_code == 401


# ── anciens JWT (coexistence) ─────────────────────────────────────────
def test_legacy_jwt_converti_une_seule_session():
    c, u = client(), mkuser("organizer")
    rt = legacy_refresh(u, iat=datetime.utcnow() - timedelta(days=1))
    sids = set()
    for _ in range(3):
        r = c.post("/auth/refresh", json={"refresh_token": rt})
        assert r.status_code == 200, r.text
        sids.add(claims(r.json()["access_token"])["sid"])
    assert len(sids) == 1 and len(q(AuthSession, user_id=u.id)) == 1
    s = sess(sids.pop())
    assert s.mode == "body" and abs((s.absolute_expires_at - (datetime.utcnow() + timedelta(days=6))).total_seconds()) < 60


def test_legacy_jwt_expire_ou_mauvais_role_401():
    c, u = client(), mkuser()
    assert c.post("/auth/refresh", json={"refresh_token": legacy_refresh(u, iat=datetime.utcnow() - timedelta(days=8))}).status_code == 401
    bad = jwt.encode({"sub": str(u.id), "role": "admin", "type": "refresh", "iat": datetime.utcnow(),
                      "exp": datetime.utcnow() + timedelta(days=7)}, settings.SECRET_KEY, algorithm=settings.ALGORITHM)
    assert c.post("/auth/refresh", json={"refresh_token": bad}).status_code == 401
    acc = legacy_access(u)  # un jeton d'accès n'est pas un jeton de renouvellement
    assert c.post("/auth/refresh", json={"refresh_token": acc}).status_code == 401


def test_legacy_staff_plafond_12h():
    c, u = client(), mkuser("staff", staff_function="commercial")
    # Avant la date limite 2FA staff : ancien jeton accepté s'il a moins de 12 h.
    with mock.patch.object(settings, "TWO_FACTOR_STAFF_DEADLINE", "2099-01-01"):
        assert c.post("/auth/refresh", json={"refresh_token": legacy_refresh(u, iat=datetime.utcnow() - timedelta(hours=13))}).status_code == 401
        assert c.post("/auth/refresh", json={"refresh_token": legacy_refresh(u, iat=datetime.utcnow() - timedelta(hours=1))}).status_code == 200
    # Après : 2FA obligatoire, un ancien jeton sans session « pin+otp » ne renouvelle plus rien.
    with mock.patch.object(settings, "TWO_FACTOR_STAFF_DEADLINE", "2000-01-01"):
        assert c.post("/auth/refresh", json={"refresh_token": legacy_refresh(u, iat=datetime.utcnow() - timedelta(hours=1))}).status_code == 401


def test_legacy_access_sans_sid_accepte_puis_refuse_apres_revocation():
    c, u = client(), mkuser()
    old_acc = legacy_access(u, iat=datetime.utcnow() - timedelta(minutes=1))
    old_rt = legacy_refresh(u, iat=datetime.utcnow() - timedelta(days=1))
    assert c.get("/auth/me", headers=bearer(old_acc)).status_code == 200
    d = login(c, u).json()
    r = c.put("/auth/pin", json={"old_pin": PIN, "new_pin": "730519"}, headers=bearer(d["access_token"]))
    assert r.status_code == 200, r.text
    assert c.get("/auth/me", headers=bearer(old_acc)).status_code == 401
    assert c.post("/auth/refresh", json={"refresh_token": old_rt}).status_code == 401
    assert q(AuthRevocation, user_id=u.id)


# ── révocations ───────────────────────────────────────────────────────
def test_changement_pin_ferme_les_autres_garde_la_courante():
    c, u = client(), mkuser("organizer")
    a, b = login(c, u).json(), login(c, u).json()
    r = c.put("/auth/pin", json={"old_pin": PIN, "new_pin": "730519"}, headers=bearer(a["access_token"]))
    assert r.status_code == 200
    assert c.get("/auth/me", headers=bearer(a["access_token"])).status_code == 200
    assert c.post("/auth/refresh", json={"refresh_token": a["refresh_token"]}).status_code == 200
    assert c.get("/auth/me", headers=bearer(b["access_token"])).status_code == 401          # immédiat
    assert c.post("/auth/refresh", json={"refresh_token": b["refresh_token"]}).status_code == 401
    assert sess(claims(b["access_token"])["sid"]).revoked_reason == "pin_changed"
    assert logs(u.id, "sessions_revoked")


def test_reset_pin_ferme_tout():
    from models.user import PasswordReset
    c = client()
    email = "u%d@test.cf" % random.randint(0, 10**9)
    u = mkuser(email=email)
    a = login(c, u).json()
    db = SessionLocal(); db.add(PasswordReset(email=email, code="ABCDEF")); db.commit(); db.close()
    r = c.post("/auth/reset-password", json={"email": email, "code": "ABCDEF", "new_password": "610284"})
    assert r.status_code == 200, r.text
    assert c.get("/auth/me", headers=bearer(a["access_token"])).status_code == 401
    assert c.post("/auth/refresh", json={"refresh_token": a["refresh_token"]}).status_code == 401


def test_admin_reset_pin_et_desactivation_staff():
    c = client()
    admin = mkuser("admin")
    staff = mkuser("staff", staff_function="commercial")
    adm = login(c, admin).json()
    st = login(c, staff).json()
    r = c.post("/admin/staff/%d/reset-pin" % staff.id, headers=bearer(adm["access_token"]))
    assert r.status_code == 200, r.text
    assert c.post("/auth/refresh", json={"refresh_token": st["refresh_token"]}).status_code == 401
    assert c.get("/auth/me", headers=bearer(st["access_token"])).status_code == 401
    # désactivation puis réactivation : les anciennes sessions ne reviennent pas
    staff2 = mkuser("staff", staff_function="cm")
    st2 = login(c, staff2).json()
    assert c.delete("/admin/staff/%d" % staff2.id, headers=bearer(adm["access_token"])).status_code == 200
    db = SessionLocal(); x = db.get(User, staff2.id); x.is_active = True; db.commit(); db.close()
    assert c.post("/auth/refresh", json={"refresh_token": st2["refresh_token"]}).status_code == 401


def test_admin_desactive_utilisateur():
    c = client()
    admin, fan = mkuser("admin"), mkuser()
    adm, f = login(c, admin).json(), login(c, fan).json()
    assert c.put("/admin/users/%d" % fan.id, json={"is_active": False}, headers=bearer(adm["access_token"])).status_code == 200
    db = SessionLocal(); x = db.get(User, fan.id); x.is_active = True; db.commit(); db.close()
    assert c.post("/auth/refresh", json={"refresh_token": f["refresh_token"]}).status_code == 401


def test_role_change_refuse_session():
    c, u = client(), mkuser()
    d = login(c, u).json()
    db = SessionLocal(); x = db.get(User, u.id); x.role = "organizer"; db.commit(); db.close()
    assert c.get("/auth/me", headers=bearer(d["access_token"])).status_code == 401
    assert c.post("/auth/refresh", json={"refresh_token": d["refresh_token"]}).status_code == 401


def test_agent_supprime_cascade():
    """Organisateur qui retire un agent sans historique : DELETE users → sessions en cascade (pas de 500)."""
    from models.event import Event
    c = client()
    orga = mkuser("organizer", org_name="Org X")
    db = SessionLocal()
    ev = Event(title="Ev test", organizer_id=orga.id, event_date=datetime.utcnow() + timedelta(days=3),
               location="Bangui", price=0, total_seats=10, is_active=True)
    db.add(ev); db.commit(); db.refresh(ev); evid = ev.id; db.close()
    o = login(c, orga).json()
    ph = phone()
    r = c.post("/organizer/create-agent", json={"full_name": "Agent Un", "phone_number": ph, "pin_code": PIN, "event_id": evid},
               headers=bearer(o["access_token"]))
    assert r.status_code == 200, r.text
    agent = q(User, phone_number=ph)[0]
    a = login(c, agent).json()
    r = c.delete("/organizer/agents/%d" % agent.id, headers=bearer(o["access_token"]))
    assert r.status_code == 200, r.text
    assert not q(User, id=agent.id) and not q(AuthSession, user_id=agent.id)
    assert c.post("/auth/refresh", json={"refresh_token": a["refresh_token"]}).status_code == 401


# ── logout ────────────────────────────────────────────────────────────
def test_logout_body():
    c, u = client(), mkuser()
    d = login(c, u).json()
    r = c.post("/auth/logout", json={"refresh_token": d["refresh_token"]})
    assert r.status_code == 200
    assert c.post("/auth/refresh", json={"refresh_token": d["refresh_token"]}).status_code == 401
    assert c.get("/auth/me", headers=bearer(d["access_token"])).status_code == 401
    assert logs(u.id, "logout")
    assert c.post("/auth/logout", json={"refresh_token": d["refresh_token"]}).status_code == 200   # idempotent
    assert c.post("/auth/logout").status_code == 200


def test_logout_par_jeton_acces():
    c, u = client(), mkuser()
    d = login(c, u).json()
    assert c.post("/auth/logout", headers=bearer(d["access_token"])).status_code == 200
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


def test_mise_a_niveau_body_vers_cookie():
    c, u = client(), mkuser("organizer")
    d = login(c, u).json()
    r = c.post("/auth/refresh", json={"refresh_token": d["refresh_token"]}, headers={"Origin": ORIGIN, "X-GoEvent-Auth": "cookie"})
    assert r.status_code == 200, r.text
    assert _cookie(r)
    s = sess(claims(r.json()["access_token"])["sid"])
    assert s.mode == "cookie" and s.id == claims(d["access_token"])["sid"]
    assert s.absolute_expires_at - s.created_at > timedelta(days=29)
    # l'ancien jeton corps ne marche plus
    assert client().post("/auth/refresh", json={"refresh_token": d["refresh_token"]}).status_code == 401
    # le cookie continue
    assert c.post("/auth/refresh", headers={"Origin": ORIGIN, "X-GoEvent-Auth": "cookie"}).status_code == 200


def test_legacy_jwt_mise_a_niveau_cookie():
    c, u = client(), mkuser()
    r = c.post("/auth/refresh", json={"refresh_token": legacy_refresh(u)}, headers={"Origin": ORIGIN, "X-GoEvent-Auth": "cookie"})
    assert r.status_code == 200 and _cookie(r)


def test_logout_cookie():
    c, u = client(), mkuser()
    login(c, u, cookie=True)
    r = c.post("/auth/logout", headers={"Origin": ORIGIN, "X-GoEvent-Auth": "cookie"})
    assert r.status_code == 200 and "max-age=0" in r.headers["set-cookie"].lower()
    c2 = client()  # même jeton rejoué
    assert c.post("/auth/refresh", headers={"Origin": ORIGIN, "X-GoEvent-Auth": "cookie"}).status_code == 401


def test_session_expiree_staff_12h():
    c, u = client(), mkuser("staff", staff_function="envoi")
    d = login(c, u).json()
    db = SessionLocal(); s = db.get(AuthSession, claims(d["access_token"])["sid"])
    s.absolute_expires_at = datetime.utcnow() - timedelta(seconds=1); db.commit(); db.close()
    assert c.get("/auth/me", headers=bearer(d["access_token"])).status_code == 401
    assert c.post("/auth/refresh", json={"refresh_token": d["refresh_token"]}).status_code == 401


def test_inactivite_expiree():
    c, u = client(), mkuser()
    d = login(c, u).json()
    db = SessionLocal(); s = db.get(AuthSession, claims(d["access_token"])["sid"])
    s.idle_expires_at = datetime.utcnow() - timedelta(seconds=1); db.commit(); db.close()
    assert c.post("/auth/refresh", json={"refresh_token": d["refresh_token"]}).status_code == 401


# ── API sessions ──────────────────────────────────────────────────────
def test_mes_sessions_et_autres_appareils():
    c, u = client(), mkuser("organizer")
    a, b, _ = login(c, u).json(), login(c, u).json(), login(c, u).json()
    lst = c.get("/auth/sessions", headers=bearer(a["access_token"])).json()
    assert len(lst) == 3 and sum(1 for x in lst if x["current"]) == 1
    r = c.post("/auth/sessions/revoke-others", headers=bearer(a["access_token"]))
    assert r.json()["revoked"] == 2
    assert c.get("/auth/me", headers=bearer(b["access_token"])).status_code == 401
    assert len(c.get("/auth/sessions", headers=bearer(a["access_token"])).json()) == 1


def test_admin_sessions():
    c = client()
    admin, staff, fan = mkuser("admin"), mkuser("staff", staff_function="commercial"), mkuser()
    adm = login(c, admin).json()
    s1, s2 = login(c, staff).json(), login(c, staff).json()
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
    f = login(c, fan).json()
    st = login(c, mkuser("staff", staff_function="commercial")).json()
    assert c.get("/admin/users/%d/sessions" % staff.id, headers=bearer(f["access_token"])).status_code == 403
    assert c.get("/admin/users/%d/sessions" % staff.id, headers=bearer(st["access_token"])).status_code == 403


def test_admin_revoke_all_sur_soi_garde_la_courante():
    c, admin = client(), mkuser("admin")
    a, b = login(c, admin).json(), login(c, admin).json()
    r = c.post("/admin/users/%d/sessions/revoke-all" % admin.id, headers=bearer(a["access_token"]))
    assert r.json()["revoked"] == 1
    assert c.get("/auth/me", headers=bearer(a["access_token"])).status_code == 200
    assert c.get("/auth/me", headers=bearer(b["access_token"])).status_code == 401


# ── plus d'heuristique IP ─────────────────────────────────────────────
def test_plus_de_controle_ip():
    c, u = client(), mkuser()
    d = login(c, u).json()
    for ip in ("1.1.1.1", "2.2.2.2", "3.3.3.3"):
        assert c.get("/auth/me", headers={**bearer(d["access_token"]), "X-Forwarded-For": ip}).status_code == 200
    assert not logs(u.id, "ip_change")


def test_optional_user_session_revoquee():
    from core.security import get_optional_user
    from fastapi.security import HTTPAuthorizationCredentials
    c, u = client(), mkuser()
    d = login(c, u).json()
    db = SessionLocal()
    cred = HTTPAuthorizationCredentials(scheme="Bearer", credentials=d["access_token"])
    assert get_optional_user(cred, db).id == u.id
    c.post("/auth/logout", json={"refresh_token": d["refresh_token"]})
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
    d = login(c, u).json()
    limiter.enabled = True
    codes = [c.post("/auth/refresh", json={"refresh_token": d["refresh_token"]}).status_code for _ in range(32)]
    assert codes[:30] == [200] * 30 and 429 in codes[30:]


def test_sentry_filtre_logout_et_cookie():
    ev = {"request": {"url": "https://api.goevent.africa/auth/logout", "data": '{"refresh_token":"x"}',
                      "headers": {"cookie": "__Secure-ge_rt=abc", "authorization": "Bearer y", "user-agent": "z"}}}
    out = main._sentry_before_send(ev, None)
    assert out["request"]["data"].startswith("[FILTERED")
    assert set(out["request"]["headers"]) == {"user-agent"}
