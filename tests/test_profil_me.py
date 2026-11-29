"""Lot 3 — serveur : profil complet pour les écrans de compte (plus de cache navigateur)."""
from fastapi.testclient import TestClient
import main
from helpers import mkuser, login, bearer


def test_me_orange_money_et_photo():
    c = TestClient(main.app, base_url="https://testserver")
    u = mkuser("organizer", orange_money="+23675112233", profile_picture="data:image/png;base64,AAAA")
    d = login(c, u).json()
    me = c.get("/auth/me", headers=bearer(d["access_token"])).json()
    assert me["orange_money"] == "+23675112233" and me["has_picture"] is True
    assert "profile_picture" not in me
    pic = c.get("/auth/me/picture", headers=bearer(d["access_token"])).json()
    assert pic["profile_picture"] == "data:image/png;base64,AAAA"


def test_me_sans_photo_et_auth_obligatoire():
    c = TestClient(main.app, base_url="https://testserver")
    u = mkuser("fan")
    d = login(c, u).json()
    assert c.get("/auth/me", headers=bearer(d["access_token"])).json()["has_picture"] is False
    assert c.get("/auth/me/picture", headers=bearer(d["access_token"])).json()["profile_picture"] is None
    assert c.get("/auth/me/picture").status_code == 401


def test_profil_de_session_agent_event_id():
    c = TestClient(main.app, base_url="https://testserver")
    u = mkuser("agent")
    d = login(c, u).json()
    assert "agent_event_id" in d["user"]
