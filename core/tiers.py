"""
core/tiers.py — Catégories de billets (lot F).

Format unique en base (events.ticket_tiers, JSONB) :
  {"name": "VIP", "price": 15000, "seats": 50, "per_ticket": 6}
- seats (facultatif) : nombre de billets de la catégorie. Absent = pas de plafond propre
  (seul total_seats limite). Ancien format accepté en lecture : « quantity ».
- per_ticket (facultatif, 1 par défaut) : personnes admises avec UN billet (table de 6 :
  un QR, 6 entrées). Le compteur seats_sold reste en billets.
Avant : le formulaire demandait les places par catégorie, le serveur ne les appliquait jamais
(une catégorie VIP de 50 places se vendait 500 fois).
"""
from fastapi import HTTPException
from sqlalchemy import func

from models.ticket import Ticket

# Billets qui occupent une place de la catégorie (paiement en cours compris, comme seats_sold)
OCCUPES = ("en_attente_om", "paye", "paye_cash", "reservation_cash")


def plafond(tier: dict):
    v = tier.get("seats", tier.get("quantity"))
    try:
        v = int(v)
    except (TypeError, ValueError):
        return None
    return v if v > 0 else None


def par_billet(tier: dict) -> int:
    try:
        return max(1, int(tier.get("per_ticket") or 1))
    except (TypeError, ValueError):
        return 1


def trouver(event, name):
    if not name or not event.ticket_tiers:
        return None
    return next((t for t in event.ticket_tiers if t.get("name") == name), None)


def vendus(db, event_id: int) -> dict:
    """Billets occupés par catégorie, en une requête."""
    return dict(db.query(Ticket.tier_name, func.count(Ticket.id)).filter(
        Ticket.event_id == event_id, Ticket.payment_status.in_(OCCUPES), Ticket.tier_name.isnot(None),
    ).group_by(Ticket.tier_name).all())


def exiger_categorie(event, tier_name):
    """Événement à catégories : la catégorie est obligatoire et doit exister (sinon un achat sans
    catégorie passait au prix de base, hors plafond)."""
    if not event.ticket_tiers:
        return None
    tier = trouver(event, tier_name)
    if not tier:
        raise HTTPException(400, "Choisissez une catégorie de billet valide.")
    return tier


def assert_places_categorie(db, event, tier, quantity: int) -> None:
    """Sous verrou lock_event_for_booking (toutes les réservations d'un événement passent par
    ce verrou : le comptage est cohérent)."""
    cap = plafond(tier) if tier else None
    if cap is None:
        return
    pris = db.query(func.count(Ticket.id)).filter(
        Ticket.event_id == event.id, Ticket.tier_name == tier["name"], Ticket.payment_status.in_(OCCUPES),
    ).scalar() or 0
    reste = cap - pris
    if reste < quantity:
        if reste <= 0:
            raise HTTPException(409, "Plus de billets « %s » disponibles." % tier["name"])
        raise HTTPException(409, "Il ne reste que %d billet(s) « %s » : réduisez la quantité." % (reste, tier["name"]))


def publics(db, event) -> list:
    """Catégories pour la fiche : seats_available calculé par catégorie plafonnée."""
    tiers = event.ticket_tiers or []
    if not tiers:
        return []
    pris = vendus(db, event.id) if any(plafond(t) for t in tiers) else {}
    out = []
    for t in tiers:
        d = {"name": t.get("name"), "price": t.get("price"), "per_ticket": par_billet(t)}
        cap = plafond(t)
        if cap is not None:
            d["seats"] = cap
            d["seats_available"] = max(0, cap - pris.get(t.get("name"), 0))
        out.append(d)
    return out
