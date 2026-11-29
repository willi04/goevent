"""API : site statique non servi par l'API, CORS, routes principales présentes."""
from fastapi.testclient import TestClient
import main
c = TestClient(main.app)

def test_web_mount():
    assert c.get("/web/index.html").status_code == 404
    assert c.get("/web/admin.html").status_code == 404

def _preflight(origin):
    return c.options("/auth/login", headers={"Origin": origin, "Access-Control-Request-Method": "POST",
                                             "Access-Control-Request-Headers": "content-type"})

def test_cors_allowed():
    for o in ("https://goevent.africa", "https://www.goevent.africa", "http://localhost:5500"):
        r = _preflight(o)
        assert r.headers.get("access-control-allow-origin") == o, o
        assert r.headers.get("access-control-allow-credentials") == "true"

def test_cors_old_vercel():
    r = _preflight("https://goevent-core.vercel.app")
    got = "allowed" if r.headers.get("access-control-allow-origin") else "refused"
    assert got == "refused"

def test_routes_intactes():
    paths = {r.path for r in main.app.routes}
    for p in ("/auth/login", "/auth/refresh", "/auth/me", "/events", "/admin/staff"):
        assert p in paths
    assert c.get("/").json()["status"] == "En ligne"
