"""Lot A (08/12/2026) — annulation d'un événement : montants remboursés, billets gratuits,
paiement qui aboutit après l'annulation, demande de l'organisateur (contrôles, alerte, statut)."""
import uuid
from datetime import datetime, timedelta
from unittest import mock

from fastapi.testclient import TestClient

import main
from core.database import SessionLocal
from core.payment_processing import process_ngser_response
from models.event import Event
from models.partner import CancellationRequest
from models.payment import Payment
from models.promo import PromoCode, PromoUsage
from models.refund import RefundRequest
from models.ticket import Ticket
from models.user import SecurityLog
from helpers import mkuser, login, bearer


def c():
    return TestClient(main.app, base_url="https://testserver")


def mkevent(orga, days=5, price=10000, seats_sold=0):
    db = SessionLocal()
    e = Event(title="Ev %s" % uuid.uuid4().hex[:6], organizer_id=orga.id, location="Bangui", price=price,
              total_seats=100, seats_sold=seats_sold, category="Concert", is_active=True,
              event_date=datetime.utcnow() + timedelta(days=days))
    db.add(e); db.commit(); db.refresh(e); db.close()
    return e


def om_sale(ev, fan, base=10000, amount=10400, status="paye", pstatus="completed", with_payment=True, cash_amount=None):
    db = SessionLocal()
    ref = "EVT%d-%s" % (ev.id, uuid.uuid4().hex[:10].upper())
    t = Ticket(user_id=fan.id, event_id=ev.id, payment_status=status, payment_method="orange_money",
               payment_ref=ref, cash_amount=cash_amount)
    db.add(t); db.flush()
    if with_payment:
        db.add(Payment(user_id=fan.id, ticket_id=t.id, amount=amount, base_price=base, platform_fee=amount - base * 0.93,
                       organizer_amount=base * 0.93, status=pstatus, transaction_id=ref))
    db.commit(); tid = t.id; db.close()
    return ref, tid


def free_ticket(ev, fan):
    db = SessionLocal()
    t = Ticket(user_id=fan.id, event_id=ev.id, payment_status="paye", payment_method="gratuit",
               payment_ref="FREE-%s" % uuid.uuid4().hex[:8].upper(), cash_amount=0)
    db.add(t); db.commit(); tid = t.id; db.close()
    return tid


def demande(ev, orga, status="en_attente"):
    db = SessionLocal()
    cr = CancellationRequest(event_id=ev.id, organizer_id=orga.id, reason="r" * 120, status=status)
    db.add(cr); db.commit(); cid = cr.id; db.close()
    return cid


def one(model, **f):
    db = SessionLocal()
    try:
        return db.query(model).filter_by(**f).first()
    finally:
        db.close()


def every(model, **f):
    db = SessionLocal()
    try:
        return db.query(model).filter_by(**f).all()
    finally:
        db.close()


def admin_headers(cl):
    return bearer(login(cl, mkuser("admin")).json()["access_token"])


# ── Décision admin ──────────────────────────────────────────────
def test_billet_gratuit_jamais_rembourse_et_billet_paye_au_prix_paye():
    """Avant : `cash_amount or event.price` remboursait le billet gratuit (0) au prix catalogue."""
    cl = c(); orga = mkuser("organizer"); fan = mkuser("fan"); fan2 = mkuser("fan")
    ev = mkevent(orga, price=10000)
    _, paye = om_sale(ev, fan, base=7000, amount=7280)   # promo : 7 000 payés sur un billet à 10 000
    gratuit = free_ticket(ev, fan2)
    cid = demande(ev, orga)

    with mock.patch("core.email.envoyer_mail_annulation") as mail:
        r = cl.post("/admin/cancellations/%d/approve" % cid, headers=admin_headers(cl))
    assert r.status_code == 200, r.text
    assert r.json()["refunds_created"] == 1 and r.json()["free_tickets_cancelled"] == 1

    refunds = every(RefundRequest, event_id=ev.id)
    assert [(x.ticket_id, x.amount) for x in refunds] == [(paye, 7000)]
    assert one(Ticket, id=gratuit).payment_status == "annule"
    assert one(Ticket, id=paye).payment_status == "annule_rembourse_en_attente"
    assert one(Event, id=ev.id).is_active is False
    assert one(CancellationRequest, id=cid).status == "traite"


def test_montant_introuvable_bloque_sans_rien_modifier():
    cl = c(); orga = mkuser("organizer"); fan = mkuser("fan")
    ev = mkevent(orga)
    _, tid = om_sale(ev, fan, with_payment=False, cash_amount=None)
    cid = demande(ev, orga)
    r = cl.post("/admin/cancellations/%d/approve" % cid, headers=admin_headers(cl))
    assert r.status_code == 409 and "#%d" % tid in r.json()["detail"]
    assert one(Ticket, id=tid).payment_status == "paye"
    assert one(Event, id=ev.id).is_active is True
    assert one(CancellationRequest, id=cid).status == "en_attente"
    assert every(RefundRequest, event_id=ev.id) == []


def test_paiement_en_cours_laisse_a_la_reconciliation():
    cl = c(); orga = mkuser("organizer"); fan = mkuser("fan")
    ev = mkevent(orga, seats_sold=1)
    _, tid = om_sale(ev, fan, status="en_attente_om", pstatus="pending")
    cid = demande(ev, orga)
    r = cl.post("/admin/cancellations/%d/approve" % cid, headers=admin_headers(cl))
    assert r.status_code == 200 and r.json()["pending_payments"] == 1
    assert one(Ticket, id=tid).payment_status == "en_attente_om"


# ── Paiement qui aboutit après l'annulation ─────────────────────
def test_paiement_abouti_apres_annulation_rembourse_integralement():
    orga = mkuser("organizer"); fan = mkuser("fan")
    ev = mkevent(orga, seats_sold=1)
    ref, tid = om_sale(ev, fan, status="en_attente_om", pstatus="pending", amount=10400)
    db = SessionLocal()
    promo = PromoCode(organizer_id=orga.id, event_id=ev.id, code="P%s" % uuid.uuid4().hex[:6].upper(),
                      discount_type="percent", discount_value=10, used_count=1)
    db.add(promo); db.flush()
    db.add(PromoUsage(promo_id=promo.id, user_id=fan.id, ticket_id=tid, discount_fcfa=1000, status="reserved"))
    db.commit(); pid = promo.id; db.close()
    demande(ev, orga, status="traite")
    db = SessionLocal(); db.query(Event).filter_by(id=ev.id).update({"is_active": False}); db.commit(); db.close()

    db = SessionLocal()
    res = process_ngser_response(db, ref, "1", 10400)
    db.close()
    assert res["action"] == "cancelled_event_refund"
    t = one(Ticket, id=tid)
    assert t.payment_status == "annule_rembourse_en_attente"
    assert one(Payment, ticket_id=tid).status == "refund_pending"
    rr = one(RefundRequest, ticket_id=tid)
    assert rr is not None and rr.amount == 10400            # intégral : frais compris
    assert one(Event, id=ev.id).seats_sold == 0
    assert one(PromoUsage, ticket_id=tid).status == "released"
    assert one(PromoCode, id=pid).used_count == 0
    assert any(l.event_type == "cancelled_event_payment_refund" for l in every(SecurityLog, user_id=fan.id))

    db = SessionLocal()   # idempotent : un 2e passage ne crée rien
    process_ngser_response(db, ref, "1", 10400)
    db.close()
    assert len(every(RefundRequest, ticket_id=tid)) == 1


def test_evenement_seulement_retire_du_site_paiement_valide():
    """is_active = False sans annulation acceptée (retrait par l'équipe) : billets valables."""
    orga = mkuser("organizer"); fan = mkuser("fan")
    ev = mkevent(orga, seats_sold=1)
    ref, tid = om_sale(ev, fan, status="en_attente_om", pstatus="pending", amount=10400)
    demande(ev, orga, status="en_attente")
    db = SessionLocal(); db.query(Event).filter_by(id=ev.id).update({"is_active": False}); db.commit(); db.close()
    db = SessionLocal()
    with mock.patch("core.email.envoyer_billet_email"):
        res = process_ngser_response(db, ref, "1", 10400)
    db.close()
    assert res["action"] == "validated"
    assert one(Ticket, id=tid).payment_status == "paye"


# ── Demande de l'organisateur ───────────────────────────────────
def test_demande_annulation_controles_alerte_et_statut():
    cl = c(); orga = mkuser("organizer", email="orga-%s@test.local" % uuid.uuid4().hex[:6])
    mkuser("admin", email="admin-%s@test.local" % uuid.uuid4().hex[:6])
    autre = mkuser("organizer")
    ev = mkevent(orga)
    h = bearer(login(cl, orga).json()["access_token"])
    url = "/organizer/events/%d/cancel-request" % ev.id

    assert cl.post(url, json={"reason": "court"}, headers=h).status_code == 400
    h2 = bearer(login(cl, autre).json()["access_token"])
    assert cl.post(url, json={"reason": "x" * 120}, headers=h2).status_code == 404

    with mock.patch("api.organizer.envoyer_alerte_annulation_admin") as alerte:
        r = cl.post(url, json={"reason": "x" * 120}, headers=h)
    assert r.status_code == 200, r.text
    assert alerte.called and ev.title in alerte.call_args.args
    assert any(l.event_type == "event_cancel_requested" for l in every(SecurityLog, user_id=orga.id))

    r2 = cl.post(url, json={"reason": "y" * 120}, headers=h)
    assert r2.status_code == 409
    assert len(every(CancellationRequest, event_id=ev.id)) == 1

    stats = cl.get("/organizer/stats", headers=h).json()
    assert next(e for e in stats["events"] if e["id"] == ev.id)["cancellation_status"] == "en_attente"


def test_demande_annulation_refusee_apres_le_debut():
    cl = c(); orga = mkuser("organizer")
    ev = mkevent(orga, days=-1)
    h = bearer(login(cl, orga).json()["access_token"])
    r = cl.post("/organizer/events/%d/cancel-request" % ev.id, json={"reason": "x" * 120}, headers=h)
    assert r.status_code == 400 and "support" in r.json()["detail"]
    assert every(CancellationRequest, event_id=ev.id) == []
