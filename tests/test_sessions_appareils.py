"""Lot 4 — sessions : déconnexion d'un appareil par l'utilisateur, indicateur 2FA par session."""
from fastapi.testclient import TestClient
import main
from core.database import SessionLocal
from models.auth_session import AuthSession
from models.user import SecurityLog
from helpers import mkuser, login, bearer


def c():
    return TestClient(main.app, base_url="https://testserver")


def test_deconnecter_un_appareil_et_pas_celui_des_autres():
    cl = c(); fan = mkuser("fan"); other = mkuser("fan")
    a, b = login(cl, fan).json(), login(cl, fan).json()
    o = login(cl, other).json()
    ha = bearer(a["access_token"])
    lst = cl.get("/auth/sessions", headers=ha).json()
    assert len(lst) == 2 and sum(1 for x in lst if x["current"]) == 1 and all(x["two_factor"] is False for x in lst)
    other_sid = next(x["id"] for x in lst if not x["current"])
    r = cl.delete("/auth/sessions/" + other_sid, headers=ha)
    assert r.status_code == 200 and r.json() == {"revoked": 1, "current": False}
    assert cl.get("/auth/me", headers=bearer(b["access_token"])).status_code == 401
    assert cl.get("/auth/me", headers=ha).status_code == 200
    # Session d'un autre compte : introuvable (pas de fuite, pas de fermeture)
    db = SessionLocal(); osid = db.query(AuthSession).filter_by(user_id=other.id).first().id; db.close()
    assert cl.delete("/auth/sessions/" + osid, headers=ha).status_code == 404
    assert cl.get("/auth/me", headers=bearer(o["access_token"])).status_code == 200
    # Sa propre session courante
    cur = next(x["id"] for x in cl.get("/auth/sessions", headers=ha).json() if x["current"])
    assert cl.delete("/auth/sessions/" + cur, headers=ha).json()["current"] is True
    assert cl.get("/auth/me", headers=ha).status_code == 401
    db = SessionLocal(); assert db.query(SecurityLog).filter_by(user_id=fan.id, event_type="session_revoked").count() == 2; db.close()


def test_session_admin_marquee_avec_code():
    cl = c(); adm = mkuser("admin")
    d = login(cl, adm).json()
    lst = cl.get("/auth/sessions", headers=bearer(d["access_token"])).json()
    assert lst and lst[0]["two_factor"] is True and lst[0]["current"] is True
