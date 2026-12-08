"""Lot B (08/12/2026) — modification d'un événement par l'organisateur (date, lieu et prix figés après
la 1re vente), retrait du site, report par l'admin, organisateur désactivé, garde de rôle."""
import uuid
from datetime import datetime, timedelta
from unittest import mock

import pytest
from fastapi import HTTPException

from core.database import SessionLocal
from models.event import Event
from models.partner import CancellationRequest
from models.ticket import Ticket
from models.user import SecurityLog, User
from utils.locks import lock_event_for_booking
from helpers import client, mkuser, login, bearer


def mkevent(orga, days=10, price=5000, **kw):
    db = SessionLocal()
    kw.setdefault("is_active", True)
    e = Event(title="Ev %s" % uuid.uuid4().hex[:6], organizer_id=orga.id, location="Bangui", price=price,
              total_seats=100, seats_sold=0, category="Concert",
              event_date=datetime.utcnow() + timedelta(days=days), **kw)
    db.add(e); db.commit(); db.refresh(e); db.close()
    return e


def vente(ev, fan, status="paye"):
    db = SessionLocal()
    t = Ticket(user_id=fan.id, event_id=ev.id, payment_status=status, payment_method="orange_money",
               payment_ref="EVT%d-%s" % (ev.id, uuid.uuid4().hex[:8]))
    db.add(t)
    db.query(Event).filter_by(id=ev.id).update({"seats_sold": Event.seats_sold + 1})
    db.commit(); db.close()


def get(model, **f):
    db = SessionLocal()
    try:
        return db.query(model).filter_by(**f).first()
    finally:
        db.close()


def logs(uid, kind):
    db = SessionLocal()
    try:
        return [l for l in db.query(SecurityLog).filter_by(user_id=uid, event_type=kind).all()]
    finally:
        db.close()


def iso(days):
    return (datetime.utcnow() + timedelta(days=days)).replace(microsecond=0).isoformat() + "Z"


def h(c, u):
    return bearer(login(c, u).json()["access_token"])


# ── PUT /events/{id} ────────────────────────────────────────────
def test_date_dans_le_passe_refusee():
    c = client(); orga = mkuser("organizer"); ev = mkevent(orga)
    r = c.put("/events/%d" % ev.id, json={"event_date": iso(-3)}, headers=h(c, orga))
    assert r.status_code == 422
    assert get(Event, id=ev.id).event_date > datetime.utcnow()


def test_avant_toute_vente_date_lieu_prix_modifiables():
    c = client(); orga = mkuser("organizer"); ev = mkevent(orga)
    r = c.put("/events/%d" % ev.id, json={"event_date": iso(20), "location": "Salle B", "price": 7000},
              headers=h(c, orga))
    assert r.status_code == 200, r.text
    assert r.json()["changed"] == ["event_date", "location", "price"]
    e = get(Event, id=ev.id)
    assert e.location == "Salle B" and e.price == 7000 and e.event_date > datetime.utcnow() + timedelta(days=19)
    assert logs(orga.id, "event_updated")


@pytest.mark.parametrize("champ,valeur", [("event_date", None), ("location", "Ailleurs"), ("price", 1)])
def test_apres_vente_date_lieu_prix_figes(champ, valeur):
    c = client(); orga = mkuser("organizer"); fan = mkuser("fan"); ev = mkevent(orga)
    vente(ev, fan)
    body = {champ: valeur if valeur is not None else iso(-1 + 30)}
    r = c.put("/events/%d" % ev.id, json=body, headers=h(c, orga))
    assert r.status_code == 409 and "contactez GoEvent" in r.json()["detail"]
    avant, apres = ev, get(Event, id=ev.id)
    assert (apres.event_date, apres.location, apres.price) == (avant.event_date, avant.location, avant.price)


def test_paiement_en_cours_fige_aussi():
    c = client(); orga = mkuser("organizer"); fan = mkuser("fan"); ev = mkevent(orga)
    vente(ev, fan, status="en_attente_om")
    r = c.put("/events/%d" % ev.id, json={"price": 1}, headers=h(c, orga))
    assert r.status_code == 409


def test_apres_vente_titre_description_places_modifiables():
    c = client(); orga = mkuser("organizer"); fan = mkuser("fan"); ev = mkevent(orga)
    vente(ev, fan)
    r = c.put("/events/%d" % ev.id, json={"title": "Nouveau titre", "description": "<p>ok</p>", "total_seats": 150,
                                          "location": "Bangui"},   # lieu inchangé : accepté
              headers=h(c, orga))
    assert r.status_code == 200, r.text
    assert r.json()["changed"] == ["description", "title", "total_seats"]
    assert c.put("/events/%d" % ev.id, json={"total_seats": 0}, headers=h(c, orga)).status_code == 422


def test_evenement_retire_ou_commence_non_modifiable():
    c = client(); orga = mkuser("organizer")
    retire = mkevent(orga, is_active=False)
    passe = mkevent(orga, days=-1)
    hh = h(c, orga)
    assert c.put("/events/%d" % retire.id, json={"title": "Autre titre"}, headers=hh).status_code == 409
    assert c.put("/events/%d" % passe.id, json={"title": "Autre titre"}, headers=hh).status_code == 409


def test_evenement_d_autrui_et_role():
    c = client(); orga = mkuser("organizer"); autre = mkuser("organizer"); fan = mkuser("fan")
    ev = mkevent(orga)
    assert c.put("/events/%d" % ev.id, json={"title": "Pirate"}, headers=h(c, autre)).status_code == 404
    assert c.put("/events/%d" % ev.id, json={"title": "Pirate"}, headers=h(c, fan)).status_code == 403
    legacy = mkuser("organisation")   # alias legacy : toujours organisateur
    assert c.get("/organizer/stats", headers=h(c, legacy)).status_code == 200


# ── DELETE /events/{id} ─────────────────────────────────────────
def test_retrait_refuse_si_billets_vendus():
    c = client(); orga = mkuser("organizer"); fan = mkuser("fan")
    vendu, vide = mkevent(orga), mkevent(orga)
    vente(vendu, fan)
    hh = h(c, orga)
    r = c.delete("/events/%d" % vendu.id, headers=hh)
    assert r.status_code == 409 and "Annuler l'événement" in r.json()["detail"]
    assert get(Event, id=vendu.id).is_active is True
    assert c.delete("/events/%d" % vide.id, headers=hh).status_code == 200
    assert get(Event, id=vide.id).is_active is False
    assert logs(orga.id, "event_unpublished")


# ── Organisateur désactivé ──────────────────────────────────────
def test_organisateur_desactive_ni_liste_ni_vendu():
    c = client(); orga = mkuser("organizer", org_name="Orga %s" % uuid.uuid4().hex[:6]); ev = mkevent(orga)
    db = SessionLocal(); db.query(User).filter_by(id=orga.id).update({"is_active": False}); db.commit(); db.close()

    ids = [e["id"] for e in c.get("/events?limit=50&upcoming_only=true").json()["events"]]
    assert ev.id not in ids
    assert c.get("/events/%d" % ev.id).json()["is_active"] is False      # page lisible, billetterie fermée
    assert orga.id not in [o["id"] for o in c.get("/organizers").json()]
    assert c.get("/organizers/%d/card" % orga.id).status_code == 404
    db = SessionLocal()
    with pytest.raises(HTTPException) as ex:
        lock_event_for_booking(db, ev.id)
    db.rollback(); db.close()
    assert ex.value.status_code == 404


def test_organizers_compte_seulement_les_evenements_publics_en_ligne():
    c = client(); orga = mkuser("organizer")
    mkevent(orga); mkevent(orga, is_active=False); mkevent(orga, visibility="private")
    o = next(o for o in c.get("/organizers").json() if o["id"] == orga.id)
    assert o["eventsCount"] == 1


# ── Report par l'admin ──────────────────────────────────────────
def test_report_admin_previent_les_acheteurs():
    c = client(); orga = mkuser("organizer", email="o-%s@test.local" % uuid.uuid4().hex[:6])
    fan = mkuser("fan", email="f-%s@test.local" % uuid.uuid4().hex[:6])
    ev = mkevent(orga); vente(ev, fan)
    admin = mkuser("admin")
    hh = h(c, admin)   # une seule connexion : le code TOTP n'est pas rejouable
    with mock.patch("core.email.envoyer_mail_report") as mail:
        r = c.post("/admin/events/%d/reschedule" % ev.id,
                   json={"event_date": iso(40), "location": "Palais B", "reason": "Salle indisponible"},
                   headers=hh)
    assert r.status_code == 200, r.text
    assert r.json()["buyers_notified"] == 1
    e = get(Event, id=ev.id)
    assert e.location == "Palais B" and e.event_date > datetime.utcnow() + timedelta(days=39)
    dest = [call.args[0] for call in mail.call_args_list]
    assert fan.email in dest and orga.email in dest
    assert logs(admin.id, "event_rescheduled")

    sans_changement = c.post("/admin/events/%d/reschedule" % ev.id,
                             json={"event_date": e.event_date.isoformat() + "Z", "reason": "Rien ne change"},
                             headers=hh)
    assert sans_changement.status_code == 400
    assert c.post("/admin/events/%d/reschedule" % ev.id, json={"event_date": iso(-1), "reason": "Passé"},
                  headers=hh).status_code == 422


def test_evenement_annule_ni_reporte_ni_reactive():
    c = client(); orga = mkuser("organizer"); admin = mkuser("admin")
    ev = mkevent(orga, is_active=False)
    db = SessionLocal()
    db.add(CancellationRequest(event_id=ev.id, organizer_id=orga.id, reason="r" * 120, status="traite"))
    db.commit(); db.close()
    hh = h(c, admin)
    assert c.post("/admin/events/%d/reactivate" % ev.id, json={}, headers=hh).status_code == 409
    assert c.put("/admin/events/%d" % ev.id, json={"is_active": True}, headers=hh).status_code == 409
    assert c.post("/admin/events/%d/reschedule" % ev.id, json={"event_date": iso(30), "reason": "Report"},
                  headers=hh).status_code == 409
    assert get(Event, id=ev.id).is_active is False
