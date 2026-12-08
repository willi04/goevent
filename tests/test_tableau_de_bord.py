"""Lot H1 (09/12/2026) — tableau de bord organisateur : montants calculés par le serveur,
refus motivé d'une demande d'annulation."""
import uuid
from datetime import datetime, timedelta
from unittest import mock

from core.database import SessionLocal
from models.event import Event
from models.partner import CancellationRequest
from models.payment import Payment, PayoutRequest
from models.ticket import Ticket
from helpers import client, mkuser, login, bearer


def h(c, u):
    return bearer(login(c, u).json()["access_token"])


def mkevent(orga, hours=24 * 10):
    db = SessionLocal()
    e = Event(title="Ev %s" % uuid.uuid4().hex[:6], organizer_id=orga.id, location="Bangui", price=10000,
              total_seats=100, seats_sold=0, category="Concert", is_active=True,
              event_date=datetime.utcnow() + timedelta(hours=hours))
    db.add(e); db.commit(); db.refresh(e); db.close()
    return e


def vente(ev, fan, base=10000, org=9300, status="paye", pstatus="completed", method="orange_money"):
    db = SessionLocal()
    t = Ticket(user_id=fan.id, event_id=ev.id, payment_status=status, payment_method=method,
               payment_ref="EVT%d-%s" % (ev.id, uuid.uuid4().hex[:8]))
    db.add(t); db.flush()
    if method != "gratuit":
        db.add(Payment(user_id=fan.id, ticket_id=t.id, amount=base * 1.04, base_price=base, platform_fee=base * 0.11,
                       organizer_amount=org, status=pstatus, transaction_id=t.payment_ref))
    db.commit(); db.close()


def stats_event(c, oh, eid):
    return next(e for e in c.get("/organizer/stats", headers=oh).json()["events"] if e["id"] == eid)


def test_montants_serveur():
    c = client(); orga = mkuser("organizer"); fan = mkuser("fan"); oh = h(c, orga)
    passe = mkevent(orga, hours=-72)                      # retrait ouvert (48 h passées)
    vente(passe, fan); vente(passe, fan, base=8000, org=7440)          # promo : 8 000 payés
    vente(passe, fan, method="gratuit")                                 # gratuit : ni brut ni net
    vente(passe, fan, status="en_attente_om", pstatus="pending")        # en cours : pas compté
    db = SessionLocal()
    db.add(PayoutRequest(organizer_id=orga.id, event_id=passe.id, amount=5000, status="paye",
                         phone_number="+23670000000"))
    db.add(PayoutRequest(organizer_id=orga.id, event_id=passe.id, amount=3000, status="annule",
                         phone_number="+23670000000"))
    db.commit(); db.close()

    e = stats_event(c, oh, passe.id)
    f = e["finances"]
    assert e["revenue"] == 18000 and e["has_sales"] is True       # avant : seats_sold × prix
    assert f["gross_fcfa"] == 18000 and f["organizer_fee_fcfa"] == 1260 and f["net_fcfa"] == 16740
    assert f["paid_out_fcfa"] == 5000 and f["in_progress_fcfa"] == 0   # retrait annulé ignoré
    assert f["available_fcfa"] == 11740 and f["payout_blocked_reason"] is None
    assert (f["tickets_paid"], f["tickets_free"], f["tickets_pending"]) == (2, 1, 1)

    avenir = mkevent(orga)
    vente(avenir, fan)
    f2 = stats_event(c, oh, avenir.id)["finances"]
    assert f2["available_fcfa"] == 9300 and "48 h" in f2["payout_blocked_reason"]
    vide = stats_event(c, oh, mkevent(orga, hours=-72).id)
    assert vide["has_sales"] is False and vide["finances"]["payout_blocked_reason"] == "Rien à retirer pour le moment."


def test_refus_motive_d_une_demande_d_annulation():
    c = client()
    orga = mkuser("organizer", email="o-%s@test.local" % uuid.uuid4().hex[:6]); oh = h(c, orga)
    ev = mkevent(orga)
    assert c.post("/organizer/events/%d/cancel-request" % ev.id, json={"reason": "x" * 120}, headers=oh).status_code == 200
    db = SessionLocal(); cr = db.query(CancellationRequest).filter_by(event_id=ev.id).one(); db.close()

    ah = h(c, mkuser("admin"))
    assert c.post("/admin/cancellations/%d/reject" % cr.id, json={"reason": "ok"}, headers=ah).status_code == 422
    with mock.patch("core.email.envoyer_refus_annulation") as mail:
        r = c.post("/admin/cancellations/%d/reject" % cr.id, json={"reason": "Artiste confirmé, salle réservée"},
                   headers=ah)
    assert r.status_code == 200, r.text
    assert mail.called and mail.call_args.args[0] == orga.email
    assert c.post("/admin/cancellations/%d/reject" % cr.id, json={"reason": "encore"}, headers=ah).status_code == 409

    e = stats_event(c, oh, ev.id)
    assert e["cancellation_status"] == "rejete" and e["cancellation_note"] == "Artiste confirmé, salle réservée"
    assert get_event(ev.id).is_active is True
    # L'organisateur peut refaire une demande ; elle redevient « en cours d'examen »
    assert c.post("/organizer/events/%d/cancel-request" % ev.id, json={"reason": "y" * 120}, headers=oh).status_code == 200
    assert stats_event(c, oh, ev.id)["cancellation_status"] == "en_attente"
    listing = c.get("/admin/cancellations", headers=ah).json()
    assert any(x["status"] == "rejete" and x["admin_note"] for x in listing)


def get_event(eid):
    db = SessionLocal()
    try:
        return db.get(Event, eid)
    finally:
        db.close()
