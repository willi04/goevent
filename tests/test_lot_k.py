"""Lot K — fin des ventes réglable, invitations de courtoisie, promo exacte par catégorie, prix payé
dans « Mes billets », adresse saisie au paiement posée EN ATTENTE (contournement du lot V)."""
import random
import uuid
from datetime import datetime, timedelta
from unittest import mock

from core.database import SessionLocal
from models.event import Event
from models.partner import CancellationRequest
from models.promo import PromoCode
from models.ticket import Ticket
from models.user import User
from helpers import mkuser, login, bearer
from test_flux_argent import c, mkevent, sale, get, setval


def tok(cl, u):
    return bearer(login(cl, u).json()["access_token"])


def test_fin_des_ventes_reglable():
    cl = c(); orga = mkuser("organizer"); fan = mkuser("fan"); hf = tok(cl, fan)
    # Fermée la veille : événement dans 2 jours, ventes closes 50 h avant
    ev = mkevent(orga, days=2, price=0, sales_end_offset_min=-3000)
    r = cl.post("/tickets/reserve-free", json={"event_id": ev.id}, headers=hf)
    assert r.status_code == 400 and "fermée" in r.json()["detail"]
    # Vente à l'entrée : commencé il y a 1 h, ventes jusqu'à 3 h après
    ev2 = mkevent(orga, days=-1 / 24, price=0, sales_end_offset_min=180)
    r = cl.post("/tickets/reserve-free", json={"event_id": ev2.id}, headers=hf)
    assert r.status_code == 200, r.text
    d = cl.get("/events/%d" % ev2.id).json()
    assert d["sales_end_offset_min"] == 180 and d["sales_close_at"]
    # Suspendre reste possible tant que les ventes sont ouvertes
    ho = tok(cl, orga)
    assert cl.patch("/events/%d/sales" % ev2.id, json={"paused": True}, headers=ho).status_code == 200
    # Défaut inchangé : fermé au début
    ev3 = mkevent(orga, days=-1 / 24, price=0)
    assert cl.post("/tickets/reserve-free", json={"event_id": ev3.id}, headers=hf).status_code == 400
    # Bornes du réglage
    ev4 = mkevent(orga, days=5)
    assert cl.put("/events/%d" % ev4.id, json={"sales_end_offset_min": 721}, headers=ho).status_code == 422
    assert cl.put("/events/%d" % ev4.id, json={"sales_end_offset_min": -1440}, headers=ho).status_code == 200
    assert get(Event, id=ev4.id)[0].sales_end_offset_min == -1440


def test_invitations_de_courtoisie():
    cl = c(); orga = mkuser("organizer"); autre = mkuser("organizer"); fan = mkuser("fan")
    ev = mkevent(orga, days=5, seats=100)
    sale(ev, fan, n=2)
    ho = tok(cl, orga)
    r = cl.post("/organizer/events/%d/comps" % ev.id, json={"names": ["Presse Radio", "  Artiste  ", ""]}, headers=ho)
    assert r.status_code == 200, r.text
    assert [t["holder"] for t in r.json()["tickets"]] == ["Presse Radio", "Artiste"]
    assert r.json()["max"] == 10 and r.json()["issued"] == 2
    seats_avant = get(Event, id=ev.id)[0].seats_sold
    # Plafond : 10 au plus
    r = cl.post("/organizer/events/%d/comps" % ev.id, json={"names": ["I%d" % i for i in range(9)]}, headers=ho)
    assert r.status_code == 409 and "Plafond" in r.json()["detail"]
    assert get(Event, id=ev.id)[0].seats_sold == seats_avant
    # Autre organisateur
    assert cl.get("/organizer/events/%d/comps" % ev.id, headers=tok(cl, autre)).status_code == 404
    # Finances : ni payées, ni gratuites
    st = cl.get("/organizer/stats", headers=ho).json()
    f = next(e for e in st["events"] if e["id"] == ev.id)["finances"]
    assert f["tickets_comp"] == 2 and f["tickets_paid"] == 2
    # Scan : marqué « invitation »
    comps = [t for t in get(Ticket, event_id=ev.id) if t.payment_method == "courtoisie"]
    r = cl.post("/scan", json={"qr_data": comps[0].qr_hash, "event_id": ev.id}, headers=ho)
    assert r.status_code == 200 and r.json()["invitation"] is True
    # Retrait : utilisée → refus ; non utilisée → place libérée, QR refusé
    assert cl.delete("/organizer/comps/%d" % comps[0].id, headers=ho).status_code == 409
    assert cl.delete("/organizer/comps/%d" % comps[1].id, headers=ho).status_code == 200
    assert get(Event, id=ev.id)[0].seats_sold == seats_avant - 1
    assert cl.post("/scan", json={"qr_data": comps[1].qr_hash, "event_id": ev.id}, headers=ho).status_code != 200
    # Annulation de l'événement : les invitations ne bloquent pas (rien à rembourser)
    db = SessionLocal()
    cr = CancellationRequest(event_id=ev.id, organizer_id=orga.id, reason="r" * 120, status="en_attente")
    db.add(cr); db.commit(); cid = cr.id; db.close()
    with mock.patch("core.email.envoyer_mail_annulation"), mock.patch("core.email.envoyer_annulation_acceptee"):
        r = cl.post("/admin/cancellations/%d/approve" % cid, headers=tok(cl, mkuser("admin")))
    assert r.status_code == 200 and r.json()["refunds_created"] == 2


def test_promo_exacte_par_categorie():
    cl = c(); orga = mkuser("organizer")
    ev = mkevent(orga, days=5, price=7333, ticket_tiers=[{"name": "Standard", "price": 7333, "seats": 50},
                                                          {"name": "VIP", "price": 25000, "seats": 50}])
    code = "K%s" % uuid.uuid4().hex[:6].upper()
    db = SessionLocal()
    db.add(PromoCode(organizer_id=orga.id, event_id=ev.id, code=code, discount_type="percent", discount_value=15))
    code2 = "V%s" % uuid.uuid4().hex[:6].upper()
    db.add(PromoCode(organizer_id=orga.id, event_id=ev.id, tier_name="VIP", code=code2, discount_type="fixed",
                     discount_value=5000))
    db.commit(); db.close()
    r = cl.post("/promo-codes/validate", json={"event_id": ev.id, "code": code, "tier_name": "Standard"}).json()
    t = {x["name"]: x for x in r["tiers"]}
    assert t["Standard"]["new_price"] == 7333 - int(7333 * 0.15) and t["VIP"]["new_price"] == 25000 - 3750
    r = cl.post("/promo-codes/validate", json={"event_id": ev.id, "code": code2, "tier_name": "VIP"}).json()
    t = {x["name"]: x for x in r["tiers"]}
    assert t["VIP"]["new_price"] == 20000 and t["Standard"]["applicable"] is False


def test_prix_paye_dans_mes_billets_et_adresse_du_paiement_en_attente():
    cl = c(); orga = mkuser("organizer"); fan = mkuser("fan")
    ev = mkevent(orga, days=5, price=10000)
    _, ids = sale(ev, fan)
    db = SessionLocal(); db.query(Ticket).filter(Ticket.id.in_(ids)).update({"cash_amount": 8500}); db.commit(); db.close()
    gratuit = mkevent(orga, days=5, price=0)
    hf = tok(cl, fan)
    adresse = "k-%s@goevent-test.cf" % uuid.uuid4().hex[:8]
    with mock.patch("core.email.envoyer_code_verification") as m, mock.patch("core.email.envoyer_billet_email"):
        r = cl.post("/tickets/reserve-free", json={"event_id": gratuit.id, "email": adresse}, headers=hf)
    assert r.status_code == 200, r.text
    u = get(User, id=fan.id)[0]
    assert u.email is None and u.pending_email == adresse and m.called
    mes = {t["event_id"]: t["price"] for t in cl.get("/tickets/my", headers=hf).json()}
    assert mes[ev.id] == 8500 and mes[gratuit.id] == 0
    payes = {t["ticket_id"]: t["price"] for t in cl.get("/tickets/paid", headers=hf).json()}
    assert payes[ids[0]] == 8500
