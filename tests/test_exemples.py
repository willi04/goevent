"""Lot C (09/12/2026) — événements d'exemple : jamais vendus ni promus, badge (is_demo), après les
vrais événements dans les listes, masqués dès EXEMPLES_MASQUES_A vrais événements à venir."""
import uuid
from datetime import datetime, timedelta

import pytest
from fastapi import HTTPException

from core import event_query
from core.config import settings
from core.database import SessionLocal
from models.event import Event
from utils.locks import lock_event_for_booking
from helpers import client, mkuser, login, bearer


def mkevent(orga, demo=False, days=10, price=5000, title=None):
    db = SessionLocal()
    e = Event(title=title or "Ev %s" % uuid.uuid4().hex[:6], organizer_id=orga.id, location="Bangui", price=price,
              total_seats=100, seats_sold=0, category="Concert", is_active=True, is_demo=demo,
              event_date=datetime.utcnow() + timedelta(days=days))
    db.add(e); db.commit(); db.refresh(e); db.close()
    return e


@pytest.fixture
def seuil(monkeypatch):
    """Fixe le seuil de masquage et vide le cache de 60 s."""
    def regler(n):
        monkeypatch.setattr(settings, "EXEMPLES_MASQUES_A", n)
        event_query._EXEMPLES["t"] = 0.0
    yield regler
    event_query._EXEMPLES["t"] = 0.0


def ids(c, url):
    return [e["id"] for e in c.get(url).json()["events"]]


def test_exemple_jamais_vendu():
    orga = mkuser("organizer"); ev = mkevent(orga, demo=True)
    db = SessionLocal()
    with pytest.raises(HTTPException) as ex:
        lock_event_for_booking(db, ev.id)
    db.rollback(); db.close()
    assert ex.value.status_code == 409 and "exemple" in ex.value.detail


def test_exemple_gratuit_jamais_reserve():
    c = client(); orga = mkuser("organizer"); fan = mkuser("fan")
    ev = mkevent(orga, demo=True, price=0)
    r = c.post("/tickets/reserve-free", json={"event_id": ev.id, "quantity": 1},
               headers=bearer(login(c, fan).json()["access_token"]))
    assert r.status_code == 409


def test_ni_promo_ni_boost_sur_un_exemple():
    c = client(); orga = mkuser("organizer"); ev = mkevent(orga, demo=True)
    h = bearer(login(c, orga).json()["access_token"])
    r = c.post("/organizer/promo-codes", json={"code": "EX%s" % uuid.uuid4().hex[:6].upper(), "event_id": ev.id,
                                               "discount_type": "percent", "discount_value": 10}, headers=h)
    assert r.status_code == 400 and "exemple" in r.json()["detail"]
    r = c.post("/promo-codes/validate", json={"code": "X", "event_id": ev.id})
    assert r.status_code == 404


def test_exemples_apres_les_vrais_puis_masques(seuil):
    c = client(); orga = mkuser("organizer")
    tag = uuid.uuid4().hex[:8]
    vrai, exemple = mkevent(orga, days=3, title="Vrai " + tag), mkevent(orga, demo=True, days=1, title="Ex " + tag)
    url = "/events?limit=50&upcoming_only=true&q=" + tag

    seuil(10 ** 6)                                  # peu de vrais événements : exemples visibles
    liste = ids(c, url)
    assert vrai.id in liste and exemple.id in liste
    assert liste.index(vrai.id) < liste.index(exemple.id)   # même si l'exemple est plus proche
    assert c.get("/events/%d" % exemple.id).json()["is_demo"] is True

    seuil(1)                                        # assez de vrais événements : exemples masqués
    liste = ids(c, url)
    assert vrai.id in liste and exemple.id not in liste
    assert exemple.id not in [e["id"] for e in c.get("/events/%d/related?limit=12" % vrai.id).json()]
    assert c.get("/events/%d" % exemple.id).status_code == 200   # lien direct : page lisible
