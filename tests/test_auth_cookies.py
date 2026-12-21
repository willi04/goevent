"""Lot 2 — serveur : profil au refresh, cookie indicateur ge_auth, logout cookie sans en-tête."""
from fastapi.testclient import TestClient
import main
from helpers import mkuser, login, connect, refresh, claims, sess, ORIGIN, CK

H = {"Origin": ORIGIN, "X-GoEvent-Auth": "cookie"}


def cookies_of(r):
    return [v for k, v in r.headers.multi_items() if k == "set-cookie"]


def test_refresh_renvoie_le_profil():
    c, u = TestClient(main.app, base_url="https://testserver"), mkuser("staff", staff_function="commercial")
    d = connect(c, u)
    r = refresh(c, d["rt"])
    assert r.json()["user"]["id"] == u.id and r.json()["user"]["role"] == "staff"
    assert r.json()["user"]["staff_function"] == "commercial" and "must_change_pin" in r.json()["user"]
    login(c, u, cookie=True)
    r = c.post("/auth/refresh", headers=H)
    assert r.status_code == 200 and r.json()["user"]["id"] == u.id


def test_indicateur_ge_auth_local():
    c, u = TestClient(main.app, base_url="https://testserver"), mkuser("admin")
    r = login(c, u, cookie=True)
    hint = [x for x in cookies_of(r) if x.startswith("ge_auth=")]
    assert len(hint) == 1
    h = hint[0].lower()
    assert h.startswith("ge_auth=admin;") and "httponly" not in h and "path=/;" in h and "secure" in h and "domain" not in h
    rt = [x for x in cookies_of(r) if x.startswith(CK + "=")][0].lower()
    assert "httponly" in rt and "path=/auth" in rt


def test_indicateur_ge_auth_domaine_prod():
    c, u = TestClient(main.app, base_url="https://api.goevent.africa"), mkuser("staff", staff_function="cm")
    r = login(c, u, cookie=True)
    h = [x for x in cookies_of(r) if x.startswith("ge_auth=")][0].lower()
    assert "domain=goevent.africa" in h and h.startswith("ge_auth=staff;")


def test_refresh_401_efface_les_deux_cookies():
    c, u = TestClient(main.app, base_url="https://testserver"), mkuser()
    d = login(c, u, cookie=True).json()
    c.post("/auth/logout", headers={"Origin": ORIGIN})
    c.cookies.set(CK, "inconnu", domain="testserver.local", path="/auth")
    r = c.post("/auth/refresh", headers=H)
    assert r.status_code == 401
    sc = " | ".join(cookies_of(r)).lower()
    assert CK.lower() + '=""' in sc or CK.lower() + "=;" in sc
    assert 'ge_auth=""' in sc or "ge_auth=;" in sc


def test_logout_cookie_origine_seule_requete_simple():
    c, u = TestClient(main.app, base_url="https://testserver"), mkuser("admin")
    d = login(c, u, cookie=True).json()
    r = c.post("/auth/logout", headers={"Origin": ORIGIN, "Content-Type": "text/plain"})
    assert r.status_code == 200
    assert sess(claims(d["access_token"])["sid"]).revoked_reason == "logout"
    assert any(x.startswith("ge_auth=") and "max-age=0" in x.lower() for x in cookies_of(r))


def test_logout_cookie_sans_origine_ou_origine_etrangere():
    c, u = TestClient(main.app, base_url="https://testserver"), mkuser()
    d = login(c, u, cookie=True).json()
    assert c.post("/auth/logout").status_code == 403
    assert c.post("/auth/logout", headers={"Origin": "https://evil.example"}).status_code == 403
    assert sess(claims(d["access_token"])["sid"]).revoked_at is None


def test_login_sans_entete_ni_cookie_ni_indicateur():
    c, u = TestClient(main.app, base_url="https://testserver"), mkuser()
    r = c.post("/auth/login", json={"phone_number": u.phone_number, "pin_code": "482915"}, headers={"Origin": ORIGIN})
    assert r.status_code == 400 and not cookies_of(r)
