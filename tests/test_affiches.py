"""Lot E (09/12/2026) — affiches : image contrôlée et ré-encodée à l'enregistrement, jamais renvoyée
dans les listes (adresse versionnée à la place), servie par GET /events/{id}/cover.jpg."""
import base64
import io
import uuid
from datetime import datetime, timedelta

from PIL import Image

from core.database import SessionLocal
from models.event import Event
from helpers import client, mkuser, login, bearer


def data_url(fmt="PNG", size=(2400, 1800), color=(200, 30, 30)):
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, fmt)
    mime = {"PNG": "png", "JPEG": "jpeg", "WEBP": "webp"}[fmt]
    return "data:image/%s;base64,%s" % (mime, base64.b64encode(buf.getvalue()).decode())


def payload(cover):
    return {"title": "Concert %s" % uuid.uuid4().hex[:6], "location": "Bangui", "category": "Concert",
            "event_date": (datetime.utcnow() + timedelta(days=10)).isoformat() + "Z",
            "price": 5000, "total_seats": 100, "cover_image_url": cover}


def test_affiche_reencodee_et_servie_a_part():
    c = client(); orga = mkuser("organizer")
    h = bearer(login(c, orga).json()["access_token"])
    r = c.post("/events", json=payload(data_url()), headers=h)
    assert r.status_code == 200, r.text
    eid = r.json()["event_id"]
    url = r.json()["event"]["cover_image_url"]
    assert url.startswith("https://") and "/events/%d/cover.jpg?v=" % eid in url    # plus de base64

    db = SessionLocal(); stored = db.get(Event, eid).cover_image_url; db.close()
    assert stored.startswith("data:image/jpeg;base64,")                              # ré-encodée en JPEG
    img = Image.open(io.BytesIO(base64.b64decode(stored.split(",", 1)[1])))
    assert img.format == "JPEG" and max(img.size) == 1600                            # redimensionnée

    for e in c.get("/organizer/stats", headers=h).json()["events"]:
        assert not str(e.get("cover_image_url") or "").startswith("data:")

    v = url.split("v=")[1]
    r = c.get("/events/%d/cover.jpg?v=%s" % (eid, v))
    assert r.status_code == 200 and r.headers["content-type"] == "image/jpeg"
    assert "immutable" in r.headers["cache-control"] and r.headers["x-content-type-options"] == "nosniff"
    assert r.content[:3] == b"\xff\xd8\xff"
    assert "immutable" not in c.get("/events/%d/cover.jpg?v=perime" % eid).headers["cache-control"]

    # Nouvelle affiche : nouvelle adresse (le navigateur ne garde pas l'ancienne)
    r = c.put("/events/%d" % eid, json={"cover_image_url": data_url(color=(10, 120, 40))}, headers=h)
    assert r.status_code == 200, r.text
    assert c.get("/events/%d" % eid).json()["cover_image_url"] != url


def test_image_refusee():
    c = client(); orga = mkuser("organizer")
    h = bearer(login(c, orga).json()["access_token"])
    faux = "data:image/png;base64," + base64.b64encode(b"<svg onload=alert(1)>" * 20).decode()
    assert c.post("/events", json=payload(faux), headers=h).status_code == 400
    minuscule = data_url(size=(50, 50))
    assert c.post("/events", json=payload(minuscule), headers=h).status_code == 400


def test_url_externe_inchangee_et_evenement_prive_sans_affiche_publique():
    c = client(); orga = mkuser("organizer")
    h = bearer(login(c, orga).json()["access_token"])
    ext = "https://images.example.org/affiche.jpg"
    r = c.post("/events", json=payload(ext), headers=h)
    assert r.json()["event"]["cover_image_url"] == ext
    assert c.get("/events/%d/cover.jpg" % r.json()["event_id"]).status_code == 404

    db = SessionLocal()
    e = Event(title="Privé", organizer_id=orga.id, location="Bangui", price=0, total_seats=10, seats_sold=0,
              category="Concert", is_active=True, visibility="private", cover_image_url=data_url(),
              event_date=datetime.utcnow() + timedelta(days=5))
    db.add(e); db.commit(); pid = e.id; db.close()
    assert c.get("/events/%d/cover.jpg" % pid).status_code == 404
