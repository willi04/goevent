"""Lot F (09/12/2026) — catégories de billets : places par catégorie appliquées sous verrou,
catégorie obligatoire, format unique (seats, per_ticket), places restantes sur la fiche."""
import uuid
from datetime import datetime, timedelta
from unittest import mock

from helpers import client, mkuser, login, bearer


def h(c, u):
    return bearer(login(c, u).json()["access_token"])


def creer(c, orga_h, tiers, total=999):
    r = c.post("/events", json={
        "title": "Concert %s" % uuid.uuid4().hex[:6], "location": "Bangui", "category": "Concert",
        "event_date": (datetime.utcnow() + timedelta(days=10)).isoformat() + "Z",
        "price": 123, "total_seats": total, "ticket_tiers": tiers}, headers=orga_h)
    return r


def acheter(c, fan_h, eid, tier=None, qty=1):
    body = {"event_id": eid, "quantity": qty}
    if tier:
        body["tier_name"] = tier
    with mock.patch("api.payments.create_payment_session",
                    new=mock.AsyncMock(return_value=(200, {"payment_url": "https://pay.test/x"}))):
        return c.post("/payment/initiate-ngser", json=body, headers=fan_h)


def test_format_unique_capacite_et_prix_de_base():
    c = client(); oh = h(c, mkuser("organizer"))
    r = creer(c, oh, [{"name": "Standard", "price": 5000, "seats": 100, "sold": 7},
                      {"name": "Table", "price": 60000, "quantity": 10, "per_ticket": 6}])
    assert r.status_code == 200, r.text
    ev = r.json()["event"]
    assert ev["total_seats"] == 110 and ev["price"] == 5000                 # somme des catégories, moins chère
    assert ev["ticket_tiers"] == [{"name": "Standard", "price": 5000.0, "seats": 100},
                                  {"name": "Table", "price": 60000.0, "seats": 10, "per_ticket": 6}]
    doublon = creer(c, oh, [{"name": "VIP", "price": 1, "seats": 1}, {"name": "vip", "price": 2, "seats": 1}])
    assert doublon.status_code == 422
    assert creer(c, oh, [{"name": "VIP", "price": 1, "seats": 0}]).status_code == 422
    assert creer(c, oh, [{"name": "VIP", "price": 1, "seats": 1, "per_ticket": 99}]).status_code == 422


def test_plafond_de_categorie_applique():
    c = client(); oh = h(c, mkuser("organizer"))
    eid = creer(c, oh, [{"name": "Standard", "price": 5000, "seats": 50},
                        {"name": "VIP", "price": 20000, "seats": 2}]).json()["event_id"]
    f1, f2 = h(c, mkuser("fan")), h(c, mkuser("fan"))

    assert acheter(c, f1, eid, "VIP", 1).status_code == 200      # paiement en cours : place occupée
    r = acheter(c, f2, eid, "VIP", 2)
    assert r.status_code == 409 and "ne reste que 1" in r.json()["detail"]
    assert acheter(c, f2, eid, "VIP", 1).status_code == 200
    r = acheter(c, f2, eid, "VIP", 1)
    assert r.status_code == 409 and "Plus de billets « VIP »" in r.json()["detail"]
    assert acheter(c, f2, eid, "Standard", 2).status_code == 200  # l'autre catégorie reste ouverte

    tiers = {t["name"]: t for t in c.get("/events/%d" % eid).json()["ticket_tiers"]}
    assert tiers["VIP"]["seats_available"] == 0 and tiers["Standard"]["seats_available"] == 48


def test_categorie_obligatoire_et_inconnue_refusee():
    c = client(); oh = h(c, mkuser("organizer"))
    eid = creer(c, oh, [{"name": "VIP", "price": 20000, "seats": 5}]).json()["event_id"]
    fh = h(c, mkuser("fan"))
    assert acheter(c, fh, eid).status_code == 400                 # avant : prix de base, hors plafond
    assert acheter(c, fh, eid, "Inconnue").status_code == 400


def test_categorie_gratuite_plafonnee():
    c = client(); oh = h(c, mkuser("organizer"))
    eid = creer(c, oh, [{"name": "Invité", "price": 0, "seats": 1},
                        {"name": "Standard", "price": 3000, "seats": 10}]).json()["event_id"]
    r1 = c.post("/tickets/reserve-free", json={"event_id": eid, "tier_name": "Invité", "quantity": 1},
                headers=h(c, mkuser("fan")))
    assert r1.status_code == 200, r1.text
    r2 = c.post("/tickets/reserve-free", json={"event_id": eid, "tier_name": "Invité", "quantity": 1},
                headers=h(c, mkuser("fan")))
    assert r2.status_code == 409
