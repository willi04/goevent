"""Double authentification (TOTP) : connexion en deux temps, enrôlement obligatoire / volontaire,
anti-rejeu, verrou, codes de secours, sessions sans OTP refusées, réinitialisation admin."""
import time
from datetime import datetime, timedelta
from unittest import mock
import pyotp
from fastapi.testclient import TestClient
import main
from core.database import SessionLocal
from core.config import settings
from models.user import User, SecurityLog
from models.auth_session import AuthSession
from helpers import mkuser, bearer, PIN, refresh

ORIGIN = "https://goevent.africa"
COOKIE = {"X-GoEvent-Auth": "cookie", "Origin": ORIGIN}


def c():
    # Lot 3b : connexion uniquement en mode cookie (en-tête + origine sur toutes les requêtes)
    return TestClient(main.app, base_url="https://testserver", headers=COOKIE)


def u(id_):
    db = SessionLocal()
    try:
        return db.query(User).filter_by(id=id_).first()
    finally:
        db.close()


def code_for(secret, offset=0):
    t = pyotp.TOTP(secret)
    return t.at(time.time() + offset * 30)


def pin_login(cl, user, **kw):
    return cl.post("/auth/login", json={"phone_number": user.phone_number, "pin_code": PIN}, **kw)


def enroll(cl, user):
    """Enrôlement obligatoire complet → (secret, réponse d'activation)."""
    r = pin_login(cl, user).json()
    assert r.get("mfa_setup_required") and "access_token" not in r, r
    st = cl.post("/auth/2fa/setup", json={"mfa_token": r["mfa_token"]}).json()
    act = cl.post("/auth/2fa/activate", json={"mfa_token": r["mfa_token"], "code": code_for(st["secret"])})
    assert act.status_code == 200, act.text
    return st["secret"], act.json()


def test_admin_enrolement_obligatoire_puis_code_a_chaque_connexion():
    cl = c(); adm = mkuser("admin")
    secret, act = enroll(cl, adm)
    assert len(act["recovery_codes"]) == 10 and act["access_token"]
    db = SessionLocal(); s = db.query(AuthSession).filter_by(user_id=adm.id).order_by(AuthSession.created_at.desc()).first(); db.close()
    assert s.amr == "pin+otp"
    assert u(adm.id).is_2fa_enabled and u(adm.id).two_factor_secret != secret     # chiffré en base
    me = cl.get("/auth/me", headers=bearer(act["access_token"])).json()
    assert me["two_factor"]["enabled"] and me["two_factor"]["recovery_left"] == 10
    # Connexion suivante : PIN → jeton MFA, PAS de session ; code → session
    r = pin_login(cl, adm).json()
    assert r["mfa_required"] and "access_token" not in r
    v = cl.post("/auth/2fa/verify", json={"mfa_token": r["mfa_token"], "code": code_for(secret, 1)})
    assert v.status_code == 200 and v.json()["access_token"]
    # Même code rejoué → refusé (anti-rejeu)
    r = pin_login(cl, adm).json()
    v2 = cl.post("/auth/2fa/verify", json={"mfa_token": r["mfa_token"], "code": code_for(secret, 1)})
    assert v2.status_code == 401


def test_session_au_pin_seul_refusee_pour_admin():
    cl = c(); adm = mkuser("admin")
    db = SessionLocal(); from core import auth_sessions
    user = db.query(User).filter_by(id=adm.id).first()
    s, tok = auth_sessions.open_session(db, user, None)                   # session d'avant le déploiement
    from core.security import create_access_token
    access = create_access_token(user.id, user.role, s.id); db.close()
    assert cl.get("/auth/me", headers=bearer(access)).status_code == 401
    assert refresh(cl, tok).status_code == 401
    old = create_access_token(adm.id, "admin")                            # ancien jeton sans session
    assert cl.get("/auth/me", headers=bearer(old)).status_code == 401


def test_verrou_apres_5_codes_faux_et_jeton_lie_au_pin():
    cl = c(); adm = mkuser("admin")
    secret, _ = enroll(cl, adm)
    r = pin_login(cl, adm).json()
    for i in range(4):
        assert cl.post("/auth/2fa/verify", json={"mfa_token": r["mfa_token"], "code": "000000"}).status_code == 401
    assert cl.post("/auth/2fa/verify", json={"mfa_token": r["mfa_token"], "code": "000000"}).status_code == 403
    assert cl.post("/auth/2fa/verify", json={"mfa_token": r["mfa_token"], "code": code_for(secret)}).status_code == 403
    assert u(adm.id).locked_until is not None
    # Jeton invalide / mauvais usage
    assert cl.post("/auth/2fa/verify", json={"mfa_token": "x.y.z", "code": "123456"}).status_code == 401
    assert cl.post("/auth/2fa/setup", json={"mfa_token": r["mfa_token"]}).status_code == 401   # « verify » ≠ « setup »


def test_code_de_secours_usage_unique():
    cl = c(); adm = mkuser("admin")
    secret, act = enroll(cl, adm)
    rc = act["recovery_codes"][0]
    r = pin_login(cl, adm).json()
    v = cl.post("/auth/2fa/verify", json={"mfa_token": r["mfa_token"], "code": rc.lower()})
    assert v.status_code == 200
    db = SessionLocal(); assert db.query(SecurityLog).filter(SecurityLog.user_id == adm.id, SecurityLog.details.like("%secours (9%")).first(); db.close()
    r = pin_login(cl, adm).json()
    assert cl.post("/auth/2fa/verify", json={"mfa_token": r["mfa_token"], "code": rc}).status_code == 401


def test_staff_delai_de_grace_puis_obligatoire():
    cl = c(); st = mkuser("staff", staff_function="commercial")
    with mock.patch.object(settings, "TWO_FACTOR_STAFF_DEADLINE", (datetime.utcnow() + timedelta(days=3)).strftime("%Y-%m-%d")):
        d = pin_login(cl, st, headers=COOKIE).json()
        assert d["access_token"] and d["user"]["two_factor"]["deadline"] and not d["user"]["two_factor"]["required"]
        h = bearer(d["access_token"])
        assert cl.get("/auth/me", headers=h).status_code == 200
        # Activation volontaire depuis la session : la session passe « pin+otp »
        sec = cl.post("/auth/2fa/setup", json={}, headers=h).json()["secret"]
        a = cl.post("/auth/2fa/activate", json={"code": code_for(sec)}, headers=h)
        assert a.status_code == 200 and len(a.json()["recovery_codes"]) == 10
    with mock.patch.object(settings, "TWO_FACTOR_STAFF_DEADLINE", "2020-01-01"):
        assert cl.get("/auth/me", headers=h).status_code == 200          # session promue : toujours valable
        st2 = mkuser("staff", staff_function="cm")
        d2 = pin_login(cl, st2).json()
        assert d2.get("mfa_setup_required")
        # Session au PIN seul d'un staff après la date limite : refusée
        db = SessionLocal(); from core import auth_sessions
        s, tok = auth_sessions.open_session(db, db.query(User).filter_by(id=st2.id).first(), None); db.close()
        assert refresh(cl, tok).status_code == 401


def test_organisateur_facultatif_activation_desactivation():
    cl = c(); org = mkuser("organizer")
    d = pin_login(cl, org).json()
    assert d["access_token"] and d["user"]["two_factor"] == {"enabled": False, "required": False}
    h = bearer(d["access_token"])
    sec = cl.post("/auth/2fa/setup", json={}, headers=h).json()["secret"]
    assert cl.post("/auth/2fa/activate", json={"code": "123456"}, headers=h).status_code == 400
    assert cl.post("/auth/2fa/activate", json={"code": code_for(sec)}, headers=h).status_code == 200
    r = pin_login(cl, org).json()
    assert r["mfa_required"]
    v = cl.post("/auth/2fa/verify", json={"mfa_token": r["mfa_token"], "code": code_for(sec, 1)}).json()
    h2 = bearer(v["access_token"])
    assert cl.post("/auth/2fa/disable", json={"code": "000000"}, headers=h2).status_code == 401
    assert cl.post("/auth/2fa/disable", json={"code": code_for(sec, -1)}, headers=h2).status_code in (200, 401)
    if u(org.id).is_2fa_enabled:   # le code -1 a pu être « plus ancien » que le dernier accepté
        rc = cl.post("/auth/2fa/recovery-codes", json={"code": "000000"}, headers=h2)
        assert rc.status_code == 401
    # Admin/staff : jamais de désactivation
    adm = mkuser("admin"); secret, act = enroll(cl, adm)
    assert cl.post("/auth/2fa/disable", json={"code": code_for(secret, 1)}, headers=bearer(act["access_token"])).status_code == 403


def test_reinitialisation_2fa_staff_par_admin():
    cl = c(); adm = mkuser("admin"); secret, act = enroll(cl, adm)
    st = mkuser("staff", staff_function="commercial")
    with mock.patch.object(settings, "TWO_FACTOR_STAFF_DEADLINE", "2020-01-01"):
        s_secret, s_act = enroll(cl, st)
        r = cl.post("/admin/staff/%d/reset-2fa" % st.id, headers=bearer(act["access_token"]))
        assert r.status_code == 200
        assert not u(st.id).is_2fa_enabled and u(st.id).two_factor_secret is None
        assert cl.get("/auth/me", headers=bearer(s_act["access_token"])).status_code == 401   # sessions fermées
        assert pin_login(cl, st).json().get("mfa_setup_required")
        # Un staff ne peut pas réinitialiser
        assert cl.post("/admin/staff/%d/reset-2fa" % st.id, headers=bearer(s_act["access_token"])).status_code == 401


def test_changement_de_pin_invalide_le_jeton_mfa():
    cl = c(); adm = mkuser("admin"); secret, act = enroll(cl, adm)
    r = pin_login(cl, adm).json()
    db = SessionLocal(); from core.security import hash_pin
    db.query(User).filter_by(id=adm.id).update({"pin_hash": hash_pin("654321")}); db.commit(); db.close()
    assert cl.post("/auth/2fa/verify", json={"mfa_token": r["mfa_token"], "code": code_for(secret, 1)}).status_code == 401
