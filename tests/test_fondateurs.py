"""Lot D (09/12/2026) — offre fondateurs : commission organisateur 0 % sur un événement désigné par
l'admin (premier événement payant de l'organisateur), FONDATEURS_MAX organisateurs au plus, taux figé
dans chaque paiement."""
import uuid
from datetime import datetime, timedelta
from unittest import mock

import pytest

from core.config import settings
from core.database import SessionLocal
from models.event import Event
from models.founder import FounderOffer
from models.payment import Payment
from models.partner import CancellationRequest
from models.ticket import Ticket
from models.user import SecurityLog
from helpers import client, mkuser, login, bearer


def mkevent(orga, price=10000, days=10, **kw):
    db = SessionLocal()
    kw.setdefault("is_active", True)
    e = Event(title="Ev %s" % uuid.uuid4().hex[:6], organizer_id=orga.id, location="Bangui", price=price,
              total_seats=100, seats_sold=0, category="Concert",
              event_date=datetime.utcnow() + timedelta(days=days), **kw)
    db.add(e); db.commit(); db.refresh(e); db.close()
    return e


def vendu(ev, fan):
    db = SessionLocal()
    db.add(Ticket(user_id=fan.id, event_id=ev.id, payment_status="paye", payment_method="orange_money",
                  payment_ref="EVT%d-%s" % (ev.id, uuid.uuid4().hex[:8])))
    db.commit(); db.close()


def achat(c, fan_h, ev):
    with mock.patch("api.payments.create_payment_session", new=mock.AsyncMock(
            return_value=(200, {"payment_url": "https://pay.test/x"}))):
        r = c.post("/payment/initiate-ngser", json={"event_id": ev.id, "quantity": 1}, headers=fan_h)
    assert r.status_code == 200, r.text
    db = SessionLocal()
    p = db.query(Payment).filter(Payment.transaction_id == r.json()["order_ref"]).one()
    db.close()
    return p


@pytest.fixture
def plafond(monkeypatch):
    def regler(n):
        monkeypatch.setattr(settings, "FONDATEURS_MAX", n)
    return regler


@pytest.fixture
def admin_h():
    c = client()
    return c, bearer(login(c, mkuser("admin")).json()["access_token"])


def test_zero_pour_cent_sur_l_evenement_fondateur_seulement(admin_h, plafond):
    plafond(10 ** 6)
    c, ah = admin_h
    orga, fan = mkuser("organizer"), mkuser("fan")
    fondateur, autre = mkevent(orga), mkevent(orga)
    fh = bearer(login(c, fan).json()["access_token"])

    avant = achat(c, fh, fondateur)
    assert avant.organizer_amount == pytest.approx(9300)      # 7 % avant l'offre

    r = c.post("/admin/events/%d/founder" % fondateur.id, json={"note": "pilote"}, headers=ah)
    assert r.status_code == 200, r.text
    p = achat(c, fh, fondateur)
    assert p.base_price == 10000 and p.organizer_amount == 10000           # 0 % organisateur
    assert p.amount == 10400 and p.platform_fee == pytest.approx(400)      # frais acheteur 4 % inchangés
    assert achat(c, fh, autre).organizer_amount == pytest.approx(9300)     # autre événement : 7 %

    stats = c.get("/organizer/stats", headers=bearer(login(c, orga).json()["access_token"])).json()
    flags = {e["id"]: e["founder_offer"] for e in stats["events"]}
    assert flags[fondateur.id] is True and flags[autre.id] is False

    # Retrait : les ventes faites gardent leur taux, les suivantes repassent à 7 %
    assert c.delete("/admin/events/%d/founder" % fondateur.id, headers=ah).status_code == 200
    db = SessionLocal(); assert db.get(Payment, p.id).organizer_amount == 10000; db.close()
    assert achat(c, fh, fondateur).organizer_amount == pytest.approx(9300)
    db = SessionLocal()
    types = {l.event_type for l in db.query(SecurityLog).filter(SecurityLog.event_type.like("founder_offer_%")).all()}
    db.close()
    assert {"founder_offer_granted", "founder_offer_removed"} <= types


def test_premier_evenement_un_seul_et_plafond(admin_h, plafond):
    plafond(10 ** 6)
    c, ah = admin_h
    fan = mkuser("fan")

    ancien_orga = mkuser("organizer")
    deja_vendu, nouveau = mkevent(ancien_orga), mkevent(ancien_orga)
    vendu(deja_vendu, fan)
    r = c.post("/admin/events/%d/founder" % nouveau.id, json={}, headers=ah)
    assert r.status_code == 409 and "premier événement" in r.json()["detail"]

    orga = mkuser("organizer")
    e1, e2 = mkevent(orga), mkevent(orga)
    assert c.post("/admin/events/%d/founder" % e1.id, json={}, headers=ah).status_code == 200
    assert c.post("/admin/events/%d/founder" % e1.id, json={}, headers=ah).status_code == 409
    # Déplacement : possible tant que e1 n'a rien vendu…
    assert c.post("/admin/events/%d/founder" % e2.id, json={}, headers=ah).status_code == 200
    db = SessionLocal()
    assert [o.event_id for o in db.query(FounderOffer).filter_by(organizer_id=orga.id).all()] == [e2.id]
    db.close()
    # …mais plus après une vente à 0 %, sauf annulation acceptée
    vendu(e2, fan)
    assert c.post("/admin/events/%d/founder" % e1.id, json={}, headers=ah).status_code == 409
    db = SessionLocal()
    db.add(CancellationRequest(event_id=e2.id, organizer_id=orga.id, reason="r" * 120, status="traite"))
    db.query(Ticket).filter_by(event_id=e2.id).update({"payment_status": "annule_rembourse_en_attente"})
    db.commit(); db.close()
    assert c.post("/admin/events/%d/founder" % e1.id, json={}, headers=ah).status_code == 200

    # Plafond : un organisateur de plus que FONDATEURS_MAX est refusé
    db = SessionLocal(); n = db.query(FounderOffer).count(); db.close()
    plafond(n)
    plein = mkevent(mkuser("organizer"))
    r = c.post("/admin/events/%d/founder" % plein.id, json={}, headers=ah)
    assert r.status_code == 409 and "Plafond" in r.json()["detail"]


def test_evenement_exemple_ou_commence_refuse(admin_h, plafond):
    plafond(10 ** 6)
    c, ah = admin_h
    orga = mkuser("organizer")
    for ev in (mkevent(orga, is_demo=True), mkevent(orga, days=-1), mkevent(orga, is_active=False)):
        assert c.post("/admin/events/%d/founder" % ev.id, json={}, headers=ah).status_code == 409
    assert c.delete("/admin/events/%d/founder" % mkevent(orga).id, headers=ah).status_code == 404
