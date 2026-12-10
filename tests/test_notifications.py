"""Lot J — notifications organisateur : versement effectué, résumé du matin, rappel de la veille
(jamais deux fois), retrait refusé, annulation acceptée, alerte équipe à chaque demande."""
import random
from datetime import datetime, timedelta
from unittest import mock

from core import notifications as notif
from core.database import SessionLocal
from models.partner import CancellationRequest
from models.payment import Payment, PayoutRequest
from models.ticket import Ticket
from helpers import mkuser, login, bearer
from test_flux_argent import c, mkevent, sale, get, setval


def jour_fictif():
    """Date unique (la base de test est conservée d'un passage à l'autre)."""
    return datetime(2031, 1, 1) + timedelta(days=random.randint(0, 3000))


def appels(m, idx=0):
    return [call.args[idx] for call in m.call_args_list]


def test_versement_notifie_une_seule_fois():
    orga = mkuser("organizer"); sans = mkuser("organizer", email=None)
    ev = mkevent(orga); ev2 = mkevent(sans)
    db = SessionLocal()
    p = PayoutRequest(event_id=ev.id, organizer_id=orga.id, amount=50_000, status="paye", kind="avance",
                      phone_number="+23672001234", processed_at=datetime.utcnow())
    vieux = PayoutRequest(event_id=ev.id, organizer_id=orga.id, amount=10_000, status="paye",
                          processed_at=datetime.utcnow() - timedelta(days=5))
    p2 = PayoutRequest(event_id=ev2.id, organizer_id=sans.id, amount=10_000, status="paye", processed_at=datetime.utcnow())
    db.add_all([p, vieux, p2]); db.commit()
    with mock.patch("core.email.envoyer_versement_effectue") as m:
        for _ in range(2):
            notif.versements(db, datetime.utcnow())
    db.close()
    mine = [call for call in m.call_args_list if call.args[0] == orga.email]
    assert len(mine) == 1
    assert mine[0].args[3] == 50_000 and mine[0].kwargs["avance"] is True and mine[0].args[4] == "+23672001234"


def test_resume_du_matin_veille_seulement_avec_ventes():
    orga = mkuser("organizer"); fan = mkuser("fan")
    ev = mkevent(orga, days=30)
    jour = jour_fictif()
    now = jour.replace(hour=8, minute=30)                         # 9 h 30 à Bangui
    hier = jour - timedelta(days=1) + timedelta(hours=14)         # hier 15 h à Bangui
    _, ids = sale(ev, fan, n=3)
    db = SessionLocal()
    db.query(Ticket).filter(Ticket.id.in_(ids)).update({"purchased_at": hier}, synchronize_session=False)
    db.commit()
    with mock.patch("core.email.envoyer_resume_ventes") as m:
        assert notif.resumes(db, jour.replace(hour=5)) == 0        # 6 h à Bangui : trop tôt
        notif.resumes(db, now)
        notif.resumes(db, now + timedelta(minutes=5))
    db.close()
    mine = [call for call in m.call_args_list if call.args[0] == orga.email]
    assert len(mine) == 1
    (ligne,) = mine[0].args[3]
    assert ligne["payes"] == 3 and ligne["part"] == 3 * 9300 and ligne["title"] == ev.title


def test_rappel_veille_une_fois_heures_ouvrables():
    orga = mkuser("organizer")
    jour = jour_fictif()
    now = jour.replace(hour=9)                                    # 10 h à Bangui
    ev = mkevent(orga, days=0)
    setval(__import__("models.event", fromlist=["Event"]).Event, ev.id, event_date=now + timedelta(hours=20))
    annule = mkevent(orga, days=0)
    setval(__import__("models.event", fromlist=["Event"]).Event, annule.id, event_date=now + timedelta(hours=22))
    db = SessionLocal()
    db.add(CancellationRequest(event_id=annule.id, organizer_id=orga.id, reason="r" * 120, status="traite"))
    db.commit()
    with mock.patch("core.email.envoyer_rappel_veille") as m:
        assert notif.veilles(db, jour.replace(hour=22)) == 0      # 23 h à Bangui : pas d'envoi
        notif.veilles(db, now)
        notif.veilles(db, now + timedelta(minutes=5))
    db.close()
    ids = [call.args[6] for call in m.call_args_list]
    assert ids.count(ev.id) == 1 and annule.id not in ids


def test_refus_de_retrait_motive():
    cl = c(); orga = mkuser("organizer"); ev = mkevent(orga)
    db = SessionLocal()
    p = PayoutRequest(event_id=ev.id, organizer_id=orga.id, amount=20_000, status="en_attente")
    db.add(p); db.commit(); pid = p.id; db.close()
    h = bearer(login(cl, mkuser("admin")).json()["access_token"])
    with mock.patch("core.email.envoyer_retrait_refuse") as m:
        r = cl.post("/admin/payouts/%d/reject" % pid, json={"reason": "Pièce d'identité manquante"}, headers=h)
    assert r.status_code == 200 and get(PayoutRequest, id=pid)[0].status == "annule"
    assert m.call_args.args[0] == orga.email and "identité" in m.call_args.args[4]
    assert cl.post("/admin/payouts/%d/reject" % pid, json={"reason": "encore une fois"}, headers=h).status_code == 409


def test_annulation_acceptee_et_alerte_equipe():
    cl = c(); orga = mkuser("organizer"); fan = mkuser("fan")
    ev = mkevent(orga, days=5); sale(ev, fan, n=2)
    db = SessionLocal()
    cr = CancellationRequest(event_id=ev.id, organizer_id=orga.id, reason="r" * 120, status="en_attente")
    db.add(cr); db.commit(); cid = cr.id; db.close()
    adm = mkuser("admin", email="adm-%d@goevent-test.cf" % random.randint(0, 10**9))
    h = bearer(login(cl, adm).json()["access_token"])
    with mock.patch("core.email.envoyer_annulation_acceptee") as m, mock.patch("core.email.envoyer_mail_annulation"):
        r = cl.post("/admin/cancellations/%d/approve" % cid, headers=h)
    assert r.status_code == 200, r.text
    assert m.call_args.args[0] == orga.email and m.call_args.args[3] == 2

    # Demande de retrait → équipe prévenue
    orga2 = mkuser("organizer", orange_money="+23672004321"); ev2 = mkevent(orga2, days=-3); sale(ev2, fan)
    h2 = bearer(login(cl, orga2).json()["access_token"])
    with mock.patch("api.organizer.envoyer_alerte_retrait_admin") as m:
        r = cl.post("/organizer/payout-request", json={"event_id": ev2.id}, headers=h2)
    assert r.status_code == 200, r.text
    assert adm.email in m.call_args.args[0] and m.call_args.args[4] is False
