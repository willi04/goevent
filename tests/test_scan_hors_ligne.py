"""Lot G (09/12/2026) — contrôle des billets : détails au scan (catégorie, personnes, « Pour : »),
tentative renvoyée idempotente, liste hors ligne (empreintes, jamais le QR), synchronisation."""
import hashlib
import uuid
from datetime import datetime, timedelta

from core.database import SessionLocal
from models.event import Event
from models.ticket import Ticket
from models.ticket_scan import TicketScan
from helpers import client, mkuser, login, bearer


def h(c, u):
    return bearer(login(c, u).json()["access_token"])


def mkevent(orga, visibility="public"):
    db = SessionLocal()
    e = Event(title="Ev %s" % uuid.uuid4().hex[:6], organizer_id=orga.id, location="Bangui", price=5000,
              total_seats=100, seats_sold=0, category="Concert", is_active=True, visibility=visibility,
              ticket_tiers=[{"name": "Standard", "price": 5000, "seats": 50},
                            {"name": "Table", "price": 60000, "seats": 5, "per_ticket": 6}],
              event_date=datetime.utcnow() + timedelta(hours=2))
    db.add(e); db.commit(); db.refresh(e); db.close()
    return e


def billet(ev, fan, tier="Standard", status="paye", holder=None):
    db = SessionLocal()
    t = Ticket(user_id=fan.id, event_id=ev.id, payment_status=status, payment_method="orange_money",
               payment_ref="EVT%d-%s" % (ev.id, uuid.uuid4().hex[:8]), tier_name=tier, holder_label=holder)
    db.add(t); db.commit(); db.refresh(t); db.close()
    return t


def sha(s):
    return hashlib.sha256(s.encode()).hexdigest()


def get(tid):
    db = SessionLocal()
    try:
        return db.get(Ticket, tid)
    finally:
        db.close()


def test_scan_en_ligne_details_et_tentative_renvoyee():
    c = client(); orga = mkuser("organizer"); fan = mkuser("fan")
    db = SessionLocal(); db.query(type(fan)).filter_by(id=fan.id).update({"full_name": "Awa Kossi"}); db.commit(); db.close()
    ev = mkevent(orga)
    agent = h(c, mkuser("agent", agent_event_id=ev.id))
    t = billet(ev, fan, tier="Table", holder="Famille Ngai")
    u = str(uuid.uuid4())
    r = c.post("/scan", json={"qr_data": t.qr_hash, "client_uuid": u}, headers=agent)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["valid"] and d["tier_name"] == "Table" and d["per_ticket"] == 6
    assert d["holder"] == "Famille Ngai" and d["buyer"] == "Awa Kossi" and d["name"] == "Famille Ngai"

    again = c.post("/scan", json={"qr_data": t.qr_hash, "client_uuid": u}, headers=agent)   # réponse perdue
    assert again.status_code == 200 and again.json()["duplicate"] is True
    autre = c.post("/scan", json={"qr_data": t.qr_hash, "client_uuid": str(uuid.uuid4())}, headers=agent)
    assert autre.status_code == 400 and "DÉJÀ UTILISÉ" in autre.json()["detail"]


def test_liste_hors_ligne_empreintes_et_droits():
    c = client(); orga = mkuser("organizer"); fan = mkuser("fan")
    ev, autre_ev = mkevent(orga), mkevent(orga)
    valide = billet(ev, fan)
    billet(ev, fan, status="en_attente_om")                    # pas encore payé : absent
    deja = billet(ev, fan, tier="Table")
    db = SessionLocal(); db.query(Ticket).filter_by(id=deja.id).update({"is_used": True}); db.commit(); db.close()

    agent = h(c, mkuser("agent", agent_event_id=ev.id))
    r = c.get("/tickets/offline/%d" % ev.id, headers=agent)
    assert r.status_code == 200 and r.headers["cache-control"] == "no-store"
    rows = {x["i"]: x for x in r.json()["tickets"]}
    assert set(rows) == {valide.id, deja.id}
    assert rows[valide.id]["h"] == sha(valide.qr_hash) and rows[valide.id]["u"] is False
    assert rows[deja.id]["u"] is True and rows[deja.id]["p"] == 6
    assert valide.qr_hash not in r.text                          # jamais le QR lui-même

    assert c.get("/tickets/offline/%d" % autre_ev.id, headers=agent).status_code == 403
    assert c.get("/tickets/offline/%d" % ev.id, headers=h(c, fan)).status_code == 403
    prive = mkevent(orga, visibility="private")
    assert c.get("/tickets/offline/%d" % prive.id, headers=h(c, orga)).status_code == 400


def test_synchronisation_idempotente_et_conflits():
    c = client(); orga = mkuser("organizer"); fan = mkuser("fan")
    ev, autre_ev = mkevent(orga), mkevent(orga)
    t1, t2, t3 = billet(ev, fan), billet(ev, fan), billet(ev, fan)
    ailleurs = billet(autre_ev, fan)
    agent = h(c, mkuser("agent", agent_event_id=ev.id))

    # t3 scanné EN LIGNE (réponse perdue côté téléphone), puis mis en file hors ligne avec le même uuid
    u3 = str(uuid.uuid4())
    assert c.post("/scan", json={"qr_data": t3.qr_hash, "client_uuid": u3}, headers=agent).status_code == 200

    u1, u1bis = str(uuid.uuid4()), str(uuid.uuid4())
    at = (datetime.utcnow() - timedelta(minutes=5)).isoformat() + "Z"
    items = [
        {"uuid": u1, "i": t1.id, "h": sha(t1.qr_hash), "at": at},
        {"uuid": u1bis, "i": t1.id, "h": sha(t1.qr_hash), "at": at},     # même billet, autre téléphone
        {"uuid": str(uuid.uuid4()), "i": t2.id, "h": "0" * 64, "at": at},  # empreinte fausse
        {"uuid": str(uuid.uuid4()), "i": ailleurs.id, "h": sha(ailleurs.qr_hash), "at": at},
        {"uuid": u3, "i": t3.id, "h": sha(t3.qr_hash), "at": at},
        {"uuid": "pas-un-uuid", "i": t2.id, "h": sha(t2.qr_hash)},
    ]
    r = c.post("/tickets/scan/sync", json={"device_id": "tel-1", "items": items}, headers=agent)
    assert r.status_code == 200, r.text
    assert [x["status"] for x in r.json()["results"]] == ["ok", "conflict", "unknown", "forbidden", "duplicate", "invalid"]
    assert get(t1.id).is_used is True and get(t2.id).is_used is False and get(ailleurs.id).is_used is False

    again = c.post("/tickets/scan/sync", json={"items": items[:1]}, headers=agent)
    assert again.json()["results"][0]["status"] == "duplicate"
    db = SessionLocal()
    rows = db.query(TicketScan).filter(TicketScan.ticket_id == t1.id).all()
    db.close()
    assert sorted((x.conflict, x.source) for x in rows) == [(False, "offline"), (True, "offline")]
    assert c.post("/tickets/scan/sync", json={"items": []}, headers=h(c, fan)).status_code == 403
