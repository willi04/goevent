"""Lot L — avance sur recettes : ouverte par l'admin, montant serveur (taux × part en ligne, plafond),
jamais sur un 1er événement, ≥ AVANCE_MIN_BILLETS billets en ligne, à partir de J-3, une par
événement, recontrôle à la validation, déduite du solde, annulation bloquée si versée."""
import random
from datetime import datetime, timedelta
from unittest import mock

from core.database import SessionLocal
from models.advance import AdvanceAgreement
from models.event import Event
from models.partner import CancellationRequest
from models.payment import PayoutRequest
from models.user import SecurityLog
from helpers import mkuser, login, bearer
from test_flux_argent import c, mkevent, sale, get, setval, _admin_validate


def om():
    return "+2367%07d" % random.randint(0, 9999999)


def accord(orga, rate=30, cap=250_000):
    db = SessionLocal()
    db.add(AdvanceAgreement(organizer_id=orga.id, rate_pct=rate, cap_fcfa=cap, note="Engagement signé n° T-1"))
    db.commit(); db.close()


def prepare(n=60, days=2, avec_accord=True, passe=True, **kw):
    orga = mkuser("organizer", orange_money=om()); fan = mkuser("fan")
    if passe:
        sale(mkevent(orga, days=-30), fan)
    ev = mkevent(orga, days=days)
    sale(ev, fan, n=n)
    if avec_accord:
        accord(orga, **kw)
    return orga, ev


def demander(cl, orga, ev):
    h = bearer(login(cl, orga).json()["access_token"])
    return cl.post("/organizer/advance-request", json={"event_id": ev.id}, headers=h), h


def test_avance_montant_une_par_evenement_et_tableau_de_bord():
    cl = c(); orga, ev = prepare(n=60)
    r, h = demander(cl, orga, ev)
    assert r.status_code == 200, r.text
    assert r.json()["amount"] == 167_400 and r.json()["kind"] == "avance"    # 60 × 9 300 × 30 %
    p = get(PayoutRequest, event_id=ev.id)
    assert len(p) == 1 and p[0].kind == "avance" and p[0].phone_number == orga.orange_money
    assert get(SecurityLog, user_id=orga.id, event_type="advance_requested")
    r2 = cl.post("/organizer/advance-request", json={"event_id": ev.id}, headers=h)
    assert r2.status_code == 400 and "déjà" in r2.json()["detail"]
    # Le solde reste soumis à la règle des 48 h
    assert cl.post("/organizer/payout-request", json={"event_id": ev.id}, headers=h).status_code == 400
    st = cl.get("/organizer/stats", headers=h).json()
    a = next(e for e in st["events"] if e["id"] == ev.id)["advance"]
    assert a["offered"] and a["status"] == "en_attente" and a["requested_fcfa"] == 167_400
    assert a["rate_pct"] == 30 and "déjà" in a["blocked_reason"]
    assert [x["kind"] for x in cl.get("/organizer/payouts", headers=h).json()] == ["avance"]


def test_avance_plafonnee():
    cl = c(); orga, ev = prepare(n=100)          # 100 × 9 300 × 30 % = 279 000 → plafond
    r, _ = demander(cl, orga, ev)
    assert r.status_code == 200 and r.json()["amount"] == 250_000
    cl2 = c(); orga2, ev2 = prepare(n=60, rate=50, cap=100_000)
    r, _ = demander(cl2, orga2, ev2)
    assert r.status_code == 200 and r.json()["amount"] == 100_000


def test_avance_refusee_hors_conditions():
    cl = c()
    cas = [
        (dict(avec_accord=False), "non ouverte"),
        (dict(passe=False), "premier événement"),
        (dict(n=49), "50 billets"),
        (dict(days=5), "à partir du"),
        (dict(days=-0.05), "commencé"),
    ]
    for kw, attendu in cas:
        orga, ev = prepare(**kw)
        r, _ = demander(cl, orga, ev)
        assert r.status_code == 400 and attendu in r.json()["detail"], (kw, r.text)
        assert not get(PayoutRequest, event_id=ev.id)
    # Demande d'annulation en cours
    orga, ev = prepare()
    db = SessionLocal(); db.add(CancellationRequest(event_id=ev.id, organizer_id=orga.id, reason="r" * 120,
                                                    status="en_attente")); db.commit(); db.close()
    r, _ = demander(cl, orga, ev)
    assert r.status_code == 400 and "annulation" in r.json()["detail"]
    # Événement d'un autre organisateur
    autre, _ = prepare()
    r, _ = demander(cl, autre, ev)
    assert r.status_code == 404


def test_avance_validee_puis_deduite_du_solde():
    cl = c(); orga, ev = prepare(n=60)
    r, h = demander(cl, orga, ev)
    pid = get(PayoutRequest, event_id=ev.id)[0].id
    seen = {}

    async def fake_wd(order_id, amount, customer_phone):
        seen.update(amount=amount, phone=customer_phone)
        return 200, {"status_id": 1}, "{}"
    with mock.patch("api.admin.create_withdrawal_session", fake_wd):
        r = _admin_validate(cl, pid)
    assert r.status_code == 200, r.text
    assert seen == {"amount": 167_400, "phone": orga.orange_money}
    assert get(PayoutRequest, id=pid)[0].status == "paye"
    # 48 h après l'événement : le solde = part totale − avance
    setval(Event, ev.id, event_date=datetime.utcnow() - timedelta(days=3))
    r = cl.post("/organizer/payout-request", json={"event_id": ev.id}, headers=h)
    assert r.status_code == 200 and r.json()["amount"] == 558_000 - 167_400


def test_validation_recontrole_l_avance():
    cl = c(); orga, ev = prepare()
    demander(cl, orga, ev)
    pid = get(PayoutRequest, event_id=ev.id)[0].id
    db = SessionLocal(); db.query(AdvanceAgreement).filter_by(organizer_id=orga.id).delete(); db.commit(); db.close()
    with mock.patch("api.admin.create_withdrawal_session") as wd:
        r = _admin_validate(cl, pid)
    assert r.status_code == 409 and "non ouverte" in r.json()["detail"] and not wd.called
    accord(orga)
    db = SessionLocal(); db.add(CancellationRequest(event_id=ev.id, organizer_id=orga.id, reason="r" * 120,
                                                    status="en_attente")); db.commit(); db.close()
    with mock.patch("api.admin.create_withdrawal_session") as wd:
        r = _admin_validate(cl, pid)
    assert r.status_code == 409 and "annulation" in r.json()["detail"] and not wd.called
    assert get(PayoutRequest, id=pid)[0].status == "en_attente"


def test_annulation_bloquee_si_avance_versee():
    cl = c(); orga, ev = prepare()
    db = SessionLocal()
    db.add(PayoutRequest(event_id=ev.id, organizer_id=orga.id, amount=100_000, status="paye", kind="avance"))
    cr = CancellationRequest(event_id=ev.id, organizer_id=orga.id, reason="r" * 120, status="en_attente")
    db.add(cr); db.commit(); cid = cr.id; db.close()
    adm = mkuser("admin"); h = bearer(login(cl, adm).json()["access_token"])
    r = cl.post("/admin/cancellations/%d/approve" % cid, headers=h)
    assert r.status_code == 409 and "une avance" in r.json()["detail"]


def test_admin_ouvre_regle_et_ferme_l_avance():
    cl = c(); orga = mkuser("organizer"); fan = mkuser("fan")
    adm = mkuser("admin"); h = bearer(login(cl, adm).json()["access_token"])
    url = "/admin/organizers/%d/advance" % orga.id
    g = cl.get(url, headers=h).json()
    assert g["agreement"] is None and g["defaults"]["rate_pct"] == 30 and g["defaults"]["cap_fcfa"] == 250_000
    assert cl.put(url, json={"rate_pct": 60, "cap_fcfa": 250_000, "note": "Engagement n° 1"}, headers=h).status_code == 400
    assert cl.put(url, json={"rate_pct": 30, "cap_fcfa": 250_000, "note": ""}, headers=h).status_code == 422
    r = cl.put(url, json={"rate_pct": 30, "cap_fcfa": 250_000, "note": "Engagement n° 1"}, headers=h)
    assert r.status_code == 200
    r = cl.put(url, json={"rate_pct": 40, "cap_fcfa": 300_000, "note": "Engagement n° 1, 2 événements OK"}, headers=h)
    assert r.status_code == 200
    a = get(AdvanceAgreement, organizer_id=orga.id)
    assert len(a) == 1 and a[0].rate_pct == 40 and a[0].cap_fcfa == 300_000 and a[0].granted_by == adm.id
    u = next(x for x in cl.get("/admin/users", headers=h).json() if x["id"] == orga.id)
    assert u["advance"] == {"rate_pct": 40, "cap_fcfa": 300_000}
    assert len(get(SecurityLog, user_id=adm.id, event_type="advance_agreement_set")) == 2
    assert cl.delete(url, headers=h).status_code == 200
    assert not get(AdvanceAgreement, organizer_id=orga.id)
    assert cl.delete(url, headers=h).status_code == 404
    assert cl.get("/admin/organizers/%d/advance" % fan.id, headers=h).status_code == 404
