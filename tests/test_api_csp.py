"""Lot 6 — CSP de l'API."""
from fastapi.testclient import TestClient
import main
c = TestClient(main.app)

def test_csp_api_stricte():
    h = c.get("/").headers
    assert h["content-security-policy"].startswith("default-src 'none'") and h["x-frame-options"] == "DENY"
    assert "cdn.tailwindcss.com" not in h["content-security-policy"]

def test_docs_swagger_toujours_utilisable():
    r = c.get("/docs")
    assert r.status_code == 200 and "cdn.jsdelivr.net" in r.headers["content-security-policy"]
