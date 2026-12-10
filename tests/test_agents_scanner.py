"""Lot I — scanner de l'organisateur (événement en cours ou prochain, choix ?event_id) et
réaffectation des agents à un autre événement de l'organisateur."""
from core.database import SessionLocal
from models.partner import CancellationRequest
from models.user import User, SecurityLog
from helpers import mkuser, login, bearer, phone
from test_flux_argent import c, mkevent, get


def annuler(ev, orga):
    db = SessionLocal()
    db.add(CancellationRequest(event_id=ev.id, organizer_id=orga.id, reason="r" * 120, status="traite"))
    db.commit(); db.close()


def agent(ev, org_name="Orga test"):
    return mkuser("agent", agent_event_id=ev.id, org_name=org_name)


def test_scanner_organisateur_evenement_en_cours_ou_prochain():
    cl = c(); orga = mkuser("organizer"); autre = mkuser("organizer")
    proche = mkevent(orga, days=2)              # créé en premier
    lointain = mkevent(orga, days=10)           # créé ensuite : l'ancien code l'ouvrait
    passe = mkevent(orga, days=-2)
    en_cours = mkevent(orga, days=-3 / 24)      # commencé il y a 3 h
    annule = mkevent(orga, days=1); annuler(annule, orga)
    exemple = mkevent(orga, days=1, is_demo=True)
    etranger = mkevent(autre, days=1)
    h = bearer(login(cl, orga).json()["access_token"])

    r = cl.get("/agent/current-event", headers=h).json()
    assert r["event_id"] == en_cours.id and r["can_switch"] is True
    assert [e["id"] for e in r["events"]] == [en_cours.id, proche.id, lointain.id]
    assert all(e["id"] not in (passe.id, annule.id, exemple.id) for e in r["events"])

    r = cl.get("/agent/current-event?event_id=%d" % lointain.id, headers=h).json()
    assert r["event_id"] == lointain.id and r["event_name"] == lointain.title
    r = cl.get("/agent/current-event?event_id=%d" % passe.id, headers=h).json()   # test après coup
    assert r["event_id"] == passe.id
    assert cl.get("/agent/current-event?event_id=%d" % etranger.id, headers=h).status_code == 404

    # Rien à venir : pas d'événement, liste vide
    seul = mkuser("organizer"); mkevent(seul, days=-5)
    r = cl.get("/agent/current-event", headers=bearer(login(cl, seul).json()["access_token"])).json()
    assert r["event_id"] is None and r["events"] == []


def test_scanner_agent_sans_choix():
    cl = c(); orga = mkuser("organizer")
    a_ev = mkevent(orga, days=5); mkevent(orga, days=1)
    ag = agent(a_ev)
    h = bearer(login(cl, ag).json()["access_token"])
    r = cl.get("/agent/current-event?event_id=999999", headers=h).json()
    assert r["event_id"] == a_ev.id and r["can_switch"] is False and "events" not in r


def test_reaffectation_agent():
    cl = c(); orga = mkuser("organizer"); autre = mkuser("organizer")
    ev1 = mkevent(orga, days=1); ev2 = mkevent(orga, days=8)
    ag = agent(ev1)
    h = bearer(login(cl, orga).json()["access_token"])
    url = "/organizer/agents/%d" % ag.id

    r = cl.patch(url, json={"event_id": ev2.id}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["event_id"] == ev2.id
    assert get(User, id=ag.id)[0].agent_event_id == ev2.id
    assert get(SecurityLog, user_id=orga.id, event_type="agent_reassigned")

    # Droits de l'agent : passés au nouvel événement, perdus sur l'ancien
    ha = bearer(login(cl, ag).json()["access_token"])
    assert cl.get("/tickets/scan/stats/%d" % ev2.id, headers=ha).status_code == 200
    assert cl.get("/tickets/scan/stats/%d" % ev1.id, headers=ha).status_code == 403
    assert cl.get("/agent/current-event", headers=ha).json()["event_id"] == ev2.id

    # Liste de l'équipe : événement et date à jour
    lst = cl.get("/organizer/agents", headers=h).json()
    a = next(x for x in lst if x["id"] == ag.id)
    assert a["event_id"] == ev2.id and a["event_date"] and a["managed_by_goevent"] is False

    assert cl.patch(url, json={"event_id": ev2.id}, headers=h).status_code == 400          # déjà affecté
    passe = mkevent(orga, days=-2)
    r = cl.patch(url, json={"event_id": passe.id}, headers=h)
    assert r.status_code == 409 and "terminé" in r.json()["detail"]
    annule = mkevent(orga, days=3); annuler(annule, orga)
    assert cl.patch(url, json={"event_id": annule.id}, headers=h).status_code == 409
    assert cl.patch(url, json={"event_id": mkevent(autre, days=2).id}, headers=h).status_code == 404

    # Agent d'un autre organisateur : introuvable
    ag_autre = agent(mkevent(autre, days=2), org_name="Autre")
    assert cl.patch("/organizer/agents/%d" % ag_autre.id, json={"event_id": ev1.id}, headers=h).status_code == 404

    # Agent d'invitations (GoEvent) sur un événement privé de l'organisateur : refus
    prive = mkevent(orga, days=4, visibility="private")
    ag_go = agent(prive, org_name="GoEvent")
    r = cl.patch("/organizer/agents/%d" % ag_go.id, json={"event_id": ev1.id}, headers=h)
    assert r.status_code == 409 and "GoEvent" in r.json()["detail"]
    # … et pas d'agent de l'organisateur posé sur un événement privé
    r = cl.patch(url, json={"event_id": prive.id}, headers=h)
    assert r.status_code == 409 and "Invitations" in r.json()["detail"]


def test_creation_agent_refusee_sur_evenement_termine():
    cl = c(); orga = mkuser("organizer")
    h = bearer(login(cl, orga).json()["access_token"])
    body = {"full_name": "Agent Test", "phone_number": phone(), "pin_code": "482915"}
    r = cl.post("/organizer/create-agent", json={**body, "event_id": mkevent(orga, days=-2).id}, headers=h)
    assert r.status_code == 409 and "terminé" in r.json()["detail"]
    r = cl.post("/organizer/create-agent", json={**body, "event_id": mkevent(orga, days=2).id}, headers=h)
    assert r.status_code == 200, r.text


def test_scan_refuse_billet_d_un_autre_evenement_du_meme_organisateur():
    from models.ticket import Ticket
    from test_flux_argent import sale
    cl = c(); orga = mkuser("organizer"); fan = mkuser("fan")
    ce_soir = mkevent(orga, days=-1 / 24); samedi = mkevent(orga, days=3)
    sale(samedi, fan)
    t = get(Ticket, event_id=samedi.id)[0]
    h = bearer(login(cl, orga).json()["access_token"])
    r = cl.post("/scan", json={"qr_data": t.qr_hash, "event_id": ce_soir.id}, headers=h)
    assert r.status_code == 409 and samedi.title in r.json()["detail"]
    assert get(Ticket, id=t.id)[0].is_used is False
    assert get(SecurityLog, user_id=orga.id, event_type="scan_wrong_event")
    r = cl.post("/scan", json={"qr_data": t.qr_hash, "event_id": samedi.id}, headers=h)
    assert r.status_code == 200 and r.json()["valid"] is True
