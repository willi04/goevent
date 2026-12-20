"""Lot flux d'argent — serveur : retraits (montant serveur, NaN, 48 h, recontrôle, numéro figé),
contrôle de montant fail-closed, paiement tardif, webhook, réconciliation (bail), SSL, orphelins."""
import asyncio
import uuid
from datetime import datetime, timedelta
from unittest import mock
from fastapi.testclient import TestClient
import main
from core.database import SessionLocal
from core.config import settings
from models.user import User, SecurityLog
from models.event import Event
from models.ticket import Ticket
from models.payment import Payment, PayoutRequest
from models.refund import RefundRequest
from models.partner import CancellationRequest
from models.promotion import BoostOrder
from helpers import mkuser, login, bearer
from core.payment_processing import process_ngser_response


def c():
    return TestClient(main.app, base_url="https://testserver")


def mkevent(orga, days=-3, seats=100, price=10000, **kw):
    db = SessionLocal()
    kw.setdefault("is_active", True)
    e = Event(title="Ev %s" % uuid.uuid4().hex[:6], organizer_id=orga.id, event_date=datetime.utcnow() + timedelta(days=days),
              location="Bangui", price=price, total_seats=seats, category="Concert", **kw)
    db.add(e); db.commit(); db.refresh(e); db.close()
    return e


def sale(ev, fan, organizer_amount=9300, amount=10700, status="paye", pstatus="completed", ref=None, n=1):
    """n billets d'une même commande OM, avec leurs Payment."""
    db = SessionLocal()
    ref = ref or "EVT%d-%s" % (ev.id, uuid.uuid4().hex[:10].upper())
    ids = []
    for _ in range(n):
        t = Ticket(user_id=fan.id, event_id=ev.id, payment_status=status, payment_method="orange_money", payment_ref=ref)
        db.add(t); db.flush()
        db.add(Payment(user_id=fan.id, ticket_id=t.id, amount=amount, base_price=10000, platform_fee=1400,
                       organizer_amount=organizer_amount, status=pstatus, transaction_id=ref))
        ids.append(t.id)
    db.commit(); db.close()
    return ref, ids


def get(model, **f):
    db = SessionLocal()
    try:
        return db.query(model).filter_by(**f).all()
    finally:
        db.close()


def setval(model, id_, **vals):
    db = SessionLocal()
    db.query(model).filter_by(id=id_).update(vals); db.commit(); db.close()


# ── A. Retraits ─────────────────────────────────────────────────
def test_retrait_montant_calcule_par_le_serveur_et_nan_ignore():
    cl = c(); orga = mkuser("organizer", orange_money="+23672000001"); fan = mkuser("fan")
    ev = mkevent(orga); sale(ev, fan)
    h = bearer(login(cl, orga).json()["access_token"])
    r = cl.post("/organizer/payout-request", json={"event_id": ev.id, "amount": "NaN"}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["amount"] == 9300
    p = get(PayoutRequest, event_id=ev.id)
    assert len(p) == 1 and p[0].amount == 9300 and p[0].phone_number == "+23672000001"
    # Deuxième demande : plus rien de disponible (montant client « 9999999 » ignoré)
    r = cl.post("/organizer/payout-request", json={"event_id": ev.id, "amount": 9999999}, headers=h)
    assert r.status_code == 400 and "totalité" in r.json()["detail"]


def test_retrait_ancienne_demande_nan_bloque_tout_fail_closed():
    cl = c(); orga = mkuser("organizer", orange_money="+23672000002"); fan = mkuser("fan")
    ev = mkevent(orga); sale(ev, fan)
    db = SessionLocal(); db.add(PayoutRequest(event_id=ev.id, organizer_id=orga.id, amount=float("nan"), status="en_attente")); db.commit(); db.close()
    h = bearer(login(cl, orga).json()["access_token"])
    r = cl.post("/organizer/payout-request", json={"event_id": ev.id, "amount": 50000000}, headers=h)
    assert r.status_code == 400 and "incalculable" in r.json()["detail"]


def test_retrait_48h_apres_evenement():
    cl = c(); orga = mkuser("organizer", orange_money="+23672000003"); fan = mkuser("fan")
    ev = mkevent(orga, days=-1); sale(ev, fan)       # fini depuis 24 h seulement
    h = bearer(login(cl, orga).json()["access_token"])
    r = cl.post("/organizer/payout-request", json={"event_id": ev.id}, headers=h)
    assert r.status_code == 400 and "48 h" in r.json()["detail"]
    ev2 = mkevent(orga, days=5); sale(ev2, fan)      # futur
    assert cl.post("/organizer/payout-request", json={"event_id": ev2.id}, headers=h).status_code == 400


def test_retrait_evenement_annule_refuse_mais_retire_du_site_accepte():
    cl = c(); orga = mkuser("organizer", orange_money="+23672000004"); fan = mkuser("fan")
    ev = mkevent(orga); sale(ev, fan)
    db = SessionLocal(); db.add(CancellationRequest(event_id=ev.id, organizer_id=orga.id, reason="x", status="traite")); db.commit(); db.close()
    h = bearer(login(cl, orga).json()["access_token"])
    r = cl.post("/organizer/payout-request", json={"event_id": ev.id}, headers=h)
    assert r.status_code == 400 and "annulé" in r.json()["detail"]
    ev2 = mkevent(orga, is_active=False); sale(ev2, fan)   # retiré du site par l'équipe : payable
    assert cl.post("/organizer/payout-request", json={"event_id": ev2.id}, headers=h).status_code == 200


def test_retrait_changement_de_numero_trace_et_alerte():
    cl = c(); orga = mkuser("organizer", orange_money="+23672000005", email="orga5@test.cf"); fan = mkuser("fan")
    ev = mkevent(orga); sale(ev, fan)
    h = bearer(login(cl, orga).json()["access_token"])
    with mock.patch("api.organizer.envoyer_alerte_numero_retrait") as alerte:
        r = cl.post("/organizer/payout-request", json={"event_id": ev.id, "phone_number": "+23675999999"}, headers=h)
    assert r.status_code == 200
    assert alerte.called and alerte.call_args[0][0] == "orga5@test.cf" and alerte.call_args[0][3] == "+23675999999"
    assert get(PayoutRequest, event_id=ev.id)[0].phone_number == "+23675999999"
    assert get(SecurityLog, user_id=orga.id, event_type="payout_phone_changed")
    r = cl.post("/organizer/payout-request", json={"event_id": ev.id, "phone_number": "0612"}, headers=h)
    assert r.status_code == 400


def _admin_validate(cl, payout_id):
    adm = mkuser("admin")
    h = bearer(login(cl, adm).json()["access_token"])
    return cl.post("/admin/payouts/%d/validate" % payout_id, headers=h)


def test_validation_admin_recontrole_et_numero_fige():
    cl = c(); orga = mkuser("organizer", orange_money="+23672000006"); fan = mkuser("fan")
    ev = mkevent(orga); ref, ids = sale(ev, fan)
    h = bearer(login(cl, orga).json()["access_token"])
    assert cl.post("/organizer/payout-request", json={"event_id": ev.id}, headers=h).status_code == 200
    pid = get(PayoutRequest, event_id=ev.id)[0].id
    # Le profil change APRÈS la demande : le virement part quand même vers le numéro figé
    setval(User, orga.id, orange_money="+23670000000")
    seen = {}
    async def fake_wd(order_id, amount, customer_phone):
        seen.update(order_id=order_id, amount=amount, phone=customer_phone)
        return 200, {"status_id": 1}, "{}"
    with mock.patch("api.admin.create_withdrawal_session", fake_wd):
        r = _admin_validate(cl, pid)
    assert r.status_code == 200, r.text
    assert seen["phone"] == "+23672000006" and seen["amount"] == 9300
    assert get(PayoutRequest, id=pid)[0].status == "paye"


def test_validation_admin_bloquee_si_disponible_insuffisant_ou_montant_illisible():
    cl = c(); orga = mkuser("organizer", orange_money="+23672000007"); fan = mkuser("fan")
    ev = mkevent(orga); ref, ids = sale(ev, fan)
    db = SessionLocal()
    p1 = PayoutRequest(event_id=ev.id, organizer_id=orga.id, amount=9300, status="en_attente", phone_number="+23672000007")
    p2 = PayoutRequest(event_id=ev.id, organizer_id=orga.id, amount=float("inf"), status="en_attente")
    db.add_all([p1, p2]); db.commit(); i1, i2 = p1.id, p2.id; db.close()
    # Remboursement entre la demande et la validation : la cagnotte retombe à 0
    setval(Payment, get(Payment, ticket_id=ids[0])[0].id, status="refund_pending")
    with mock.patch("api.admin.create_withdrawal_session") as wd:
        r1 = _admin_validate(cl, i1)
        r2 = _admin_validate(cl, i2)
    assert r1.status_code == 409 and not wd.called
    assert r2.status_code == 400 and "illisible" in r2.json()["detail"]
    assert get(PayoutRequest, id=i1)[0].status == "en_attente"


def test_annulation_bloquee_si_virement_en_vol():
    cl = c(); orga = mkuser("organizer"); fan = mkuser("fan")
    ev = mkevent(orga); sale(ev, fan)
    db = SessionLocal()
    db.add(PayoutRequest(event_id=ev.id, organizer_id=orga.id, amount=9300, status="en_cours", payment_ref="WD1-X"))
    cr = CancellationRequest(event_id=ev.id, organizer_id=orga.id, reason="r" * 120, status="en_attente")
    db.add(cr); db.commit(); cid = cr.id; db.close()
    adm = mkuser("admin"); h = bearer(login(cl, adm).json()["access_token"])
    r = cl.post("/admin/cancellations/%d/approve" % cid, headers=h)
    assert r.status_code == 409 and "en cours" in r.json()["detail"]


# ── B. Contrôle de montant fail-closed ──────────────────────────
def test_statut_1_sans_montant_ni_valide_ni_libere():
    orga = mkuser("organizer"); fan = mkuser("fan"); ev = mkevent(orga, days=5)
    ref, ids = sale(ev, fan, status="en_attente_om", pstatus="pending")
    db = SessionLocal()
    for amount in (None, "NaN", "abc", float("inf")):
        r = process_ngser_response(db, ref, "1", amount)
        assert r["action"] == "amount_missing", (amount, r)
    db.close()
    t = get(Ticket, id=ids[0])[0]
    assert t.payment_status == "en_attente_om"
    assert get(SecurityLog, event_type="ngser_amount_missing")


def test_statut_1_montant_exact_valide_et_ecart_libere():
    orga = mkuser("organizer"); fan = mkuser("fan"); ev = mkevent(orga, days=5)
    ref, ids = sale(ev, fan, status="en_attente_om", pstatus="pending", n=2)
    db = SessionLocal()
    assert process_ngser_response(db, ref, "1", "21400")["action"] == "validated"
    ref2, ids2 = sale(ev, fan, status="en_attente_om", pstatus="pending")
    assert process_ngser_response(db, ref2, "1", 100)["action"] == "rejected_amount"
    db.close()
    assert {t.payment_status for t in get(Ticket, payment_ref=ref)} == {"paye"}
    assert get(Ticket, id=ids2[0])[0].payment_status == "echec_paiement"


def test_boost_et_retrait_sans_montant_fail_closed():
    orga = mkuser("organizer"); ev = mkevent(orga, days=5)
    db = SessionLocal()
    b = BoostOrder(organizer_id=orga.id, event_id=ev.id, boost_type="forfait", package_code="1w", duration_days=7,
                   amount_fcfa=5000, status="en_attente_om", payment_ref="BST-%s" % uuid.uuid4().hex[:16].upper())
    p = PayoutRequest(event_id=ev.id, organizer_id=orga.id, amount=9300, status="en_cours")
    db.add_all([b, p]); db.commit(); p.payment_ref = "WD%d-ABC" % p.id; db.commit()
    assert process_ngser_response(db, b.payment_ref, "1", None)["action"] == "amount_missing"
    assert process_ngser_response(db, p.payment_ref, "1", None)["action"] == "amount_missing"
    assert process_ngser_response(db, p.payment_ref, "1", 9300)["action"] == "validated"
    bid, pid = b.id, p.id
    db.close()
    assert get(BoostOrder, id=bid)[0].status == "en_attente_om"
    assert get(PayoutRequest, id=pid)[0].status == "paye"


# ── C. Paiement tardif ──────────────────────────────────────────
def test_paiement_tardif_reactive_si_places():
    orga = mkuser("organizer"); fan = mkuser("fan", email="fan-%s@test.cf" % uuid.uuid4().hex[:10])
    ev = mkevent(orga, days=5, seats=10)
    ref, ids = sale(ev, fan, status="expire_abandonne", pstatus="expired", n=2)
    db = SessionLocal()
    with mock.patch("core.email.envoyer_billet_email") as m:
        r = process_ngser_response(db, ref, "1", 21400)
    db.close()
    assert r["action"] == "late_reinstated"
    assert m.call_count == 1 and len(m.call_args.kwargs["tickets"]) == 2      # le fan reçoit enfin ses billets
    assert m.call_args.kwargs["amount"] == 21400
    assert {t.payment_status for t in get(Ticket, payment_ref=ref)} == {"paye"}
    assert {p.status for p in get(Payment, transaction_id=ref)} == {"completed"}
    assert get(Event, id=ev.id)[0].seats_sold == 2
    # Idempotent
    db = SessionLocal(); assert process_ngser_response(db, ref, "1", 21400)["action"] == "skipped"; db.close()


def test_paiement_tardif_rembourse_si_complet_ou_commence():
    orga = mkuser("organizer"); fan = mkuser("fan", orange_money="+23672111111")
    ev = mkevent(orga, days=5, seats=1); setval(Event, ev.id, seats_sold=1)
    ref, ids = sale(ev, fan, status="echec_paiement", pstatus="failed")
    ev2 = mkevent(orga, days=-1)
    ref2, ids2 = sale(ev2, fan, status="expire_abandonne", pstatus="expired")
    db = SessionLocal()
    assert process_ngser_response(db, ref, "1", 10700)["action"] == "late_refund"
    assert process_ngser_response(db, ref2, "1", 10700)["action"] == "late_refund"
    db.close()
    rr = get(RefundRequest, ticket_id=ids[0])
    assert rr and rr[0].amount == 10700 and rr[0].phone_number == "+23672111111" and rr[0].status == "a_rembourser"
    assert get(Ticket, id=ids[0])[0].payment_status == "annule_rembourse_en_attente"
    assert get(RefundRequest, ticket_id=ids2[0])
    assert get(Event, id=ev.id)[0].seats_sold == 1


def test_paiement_tardif_montant_incoherent_ou_absent():
    orga = mkuser("organizer"); fan = mkuser("fan"); ev = mkevent(orga, days=5)
    ref, ids = sale(ev, fan, status="expire_abandonne", pstatus="expired")
    db = SessionLocal()
    assert process_ngser_response(db, ref, "1", None)["action"] == "amount_missing"
    assert process_ngser_response(db, ref, "1", 5)["action"] == "rejected_amount"
    db.close()
    assert get(Ticket, id=ids[0])[0].payment_status == "expire_abandonne"
    assert not get(RefundRequest, ticket_id=ids[0])


# ── D. Webhook ──────────────────────────────────────────────────
def test_webhook_ne_libere_pas_sur_4_5_6_mais_valide_sur_1():
    cl = c(); orga = mkuser("organizer"); fan = mkuser("fan"); ev = mkevent(orga, days=5)
    ref, ids = sale(ev, fan, status="en_attente_om", pstatus="pending")
    for code in ("3", "4", "5", "6", ""):
        async def fake(order_id, code=code):
            return 200, {"code": code}
        with mock.patch("api.payments.check_payment_status", fake):
            r = cl.post("/payment/ngser-webhook", json={"order_id": ref})
        assert r.json()["action"] == "deferred", (code, r.json())
    assert get(Ticket, id=ids[0])[0].payment_status == "en_attente_om"
    async def ok(order_id):
        return 200, {"code": "1", "data": {"transaction_amount": "10700"}}
    with mock.patch("api.payments.check_payment_status", ok):
        assert cl.post("/payment/ngser-webhook", json={"order_id": ref}).json()["action"] == "validated"
    assert cl.post("/payment/ngser-webhook", json={"order_id": "x" * 200}).json()["status"] == "error"


# ── E. Réconciliation ───────────────────────────────────────────
def test_reconcile_secret_et_bail():
    cl = c()
    with mock.patch.object(settings, "RECONCILE_SECRET", "s3cret"):
        assert cl.post("/admin/reconcile", headers={"X-Reconcile-Secret": "mauvais"}).status_code == 403
        assert cl.post("/admin/reconcile").status_code == 403
        from core.reconcile import acquire_lease, release_lease
        db = SessionLocal()
        assert acquire_lease(db, "reconcile", 600)          # une autre exécution tient le bail
        r = cl.post("/admin/reconcile", headers={"X-Reconcile-Secret": "s3cret"})
        assert r.status_code == 200 and r.json()["status"] == "skipped"
        release_lease(db, "reconcile"); db.close()
        r = cl.post("/admin/reconcile", headers={"X-Reconcile-Secret": "s3cret"})
        assert r.status_code == 200 and r.json()["status"] == "success", r.text
        # Bail rendu après le passage
        db = SessionLocal(); assert acquire_lease(db, "reconcile", 1); release_lease(db, "reconcile"); db.close()


def test_orphelins_sans_preuve_liberes_apres_7_jours():
    orga = mkuser("organizer"); fan = mkuser("fan"); ev = mkevent(orga, days=30); setval(Event, ev.id, seats_sold=2)
    ref_old, ids_old = sale(ev, fan, status="en_attente_om", pstatus="pending")
    ref_new, ids_new = sale(ev, fan, status="en_attente_om", pstatus="pending")
    setval(Ticket, ids_old[0], purchased_at=datetime.utcnow() - timedelta(days=8))
    setval(Ticket, ids_new[0], purchased_at=datetime.utcnow() - timedelta(days=2))
    async def unreadable(order_id):
        return 0, {"status": "FAIL"}
    from core import reconcile
    with mock.patch.object(reconcile, "check_payment_status", unreadable):
        db = SessionLocal(); asyncio.run(reconcile.expire_old_orphans(db)); db.close()
    assert get(Ticket, id=ids_old[0])[0].payment_status == "expire_sans_preuve"
    assert get(Ticket, id=ids_new[0])[0].payment_status == "en_attente_om"
    assert get(Event, id=ev.id)[0].seats_sold == 1


def test_orphelin_boost_paye_active_au_lieu_d_expirer():
    orga = mkuser("organizer"); ev = mkevent(orga, days=5)
    db = SessionLocal()
    b = BoostOrder(organizer_id=orga.id, event_id=ev.id, boost_type="forfait", package_code="1w", duration_days=7,
                   amount_fcfa=5000, status="en_attente_om", payment_ref="BST-%s" % uuid.uuid4().hex[:16].upper(),
                   created_at=datetime.utcnow() - timedelta(hours=30))
    b2 = BoostOrder(organizer_id=orga.id, event_id=ev.id, boost_type="forfait", package_code="1w", duration_days=7,
                    amount_fcfa=5000, status="en_attente_om", payment_ref="BST-%s" % uuid.uuid4().hex[:16].upper(),
                    created_at=datetime.utcnow() - timedelta(hours=30))
    db.add_all([b, b2]); db.commit(); bid, b2id, ref1 = b.id, b2.id, b.payment_ref; db.close()
    async def status(order_id):
        return (200, {"code": "1", "data": {"transaction_amount": 5000}}) if order_id == ref1 else (200, {"code": "0"})
    from core import reconcile
    with mock.patch.object(reconcile, "check_payment_status", status):
        db = SessionLocal(); asyncio.run(reconcile.expire_old_orphans(db)); db.close()
    assert get(BoostOrder, id=bid)[0].status == "actif"
    assert get(BoostOrder, id=b2id)[0].status == "expire_abandonne"


# ── F. Divers ───────────────────────────────────────────────────
def test_ssl_ngser_fail_closed():
    for env, attendu in (("production", True), ("prod", True), ("Production", True), ("staging", True), ("development", False)):
        with mock.patch.object(settings, "ENV", env):
            assert settings.NGSER_VERIFY_SSL is attendu, env


def test_palier_prix_nan_refuse():
    from schemas.event import EventCreate
    import pytest
    with pytest.raises(Exception):
        EventCreate.model_validate({"title": "T", "description": "d", "event_date": (datetime.utcnow() + timedelta(days=3)).isoformat(),
                                    "location": "Bangui", "price": 1000, "total_seats": 10, "category": "Concert",
                                    "ticket_tiers": [{"name": "VIP", "price": "NaN"}]})
