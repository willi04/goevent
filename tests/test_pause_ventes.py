"""Lot H2 (09/12/2026) — suspendre / reprendre les ventes : événement visible, aucune vente,
billets vendus valables, seulement l'organisateur propriétaire, avant le début."""
import uuid
from datetime import datetime, timedelta
from unittest import mock

from core.database import SessionLocal
from models.event import Event
from models.user import SecurityLog
from helpers import client, mkuser, login, bearer


def h(c, u):
    return bearer(login(c, u).json()["access_token"])


def mkevent(orga, hours=240, price=5000, **kw):
    db = SessionLocal()
    kw.setdefault("is_active", True)
    e = Event(title="Ev %s" % uuid.uuid4().hex[:6], organizer_id=orga.id, location="Bangui", price=price,
              total_seats=100, seats_sold=0, category="Concert",
              event_date=datetime.utcnow() + timedelta(hours=hours), **kw)
    db.add(e); db.commit(); db.refresh(e); db.close()
    return e


def acheter(c, fh, eid):
    with mock.patch("api.payments.create_payment_session",
                    new=mock.AsyncMock(return_value=(200, {"payment_url": "https://pay.test/x"}))):
        return c.post("/payment/initiate-ngser", json={"event_id": eid, "quantity": 1}, headers=fh)


def test_pause_puis_reprise():
    c = client(); orga = mkuser("organizer"); oh = h(c, orga); fh = h(c, mkuser("fan"))
    ev, gratuit = mkevent(orga), mkevent(orga, price=0)

    r = c.patch("/events/%d/sales" % ev.id, json={"paused": True}, headers=oh)
    assert r.status_code == 200 and r.json()["sales_paused"] is True
    c.patch("/events/%d/sales" % gratuit.id, json={"paused": True}, headers=oh)
    r = acheter(c, fh, ev.id)
    assert r.status_code == 409 and "suspendues" in r.json()["detail"]
    assert c.post("/tickets/reserve-free", json={"event_id": gratuit.id, "quantity": 1}, headers=fh).status_code == 409
    d = c.get("/events/%d" % ev.id).json()
    assert d["sales_paused"] is True and d["is_active"] is True          # toujours visible
    ids = [e["id"] for e in c.get("/events?limit=50&upcoming_only=true&q=" + ev.title.split()[-1]).json()["events"]]
    assert ev.id in ids

    assert c.patch("/events/%d/sales" % ev.id, json={"paused": False}, headers=oh).json()["sales_paused"] is False
    assert acheter(c, fh, ev.id).status_code == 200
    db = SessionLocal()
    types = [l.event_type for l in db.query(SecurityLog).filter_by(user_id=orga.id).all()]
    db.close()
    assert "event_sales_paused" in types and "event_sales_resumed" in types


def test_pause_reservee_au_proprietaire_et_avant_le_debut():
    c = client(); orga = mkuser("organizer")
    ev = mkevent(orga)
    assert c.patch("/events/%d/sales" % ev.id, json={"paused": True}, headers=h(c, mkuser("organizer"))).status_code == 404
    assert c.patch("/events/%d/sales" % ev.id, json={"paused": True}, headers=h(c, mkuser("fan"))).status_code == 403
    oh = h(c, orga)
    assert c.patch("/events/%d/sales" % mkevent(orga, hours=-1).id, json={"paused": True}, headers=oh).status_code == 409
    assert c.patch("/events/%d/sales" % mkevent(orga, is_active=False).id, json={"paused": True}, headers=oh).status_code == 409
