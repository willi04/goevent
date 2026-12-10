"""
core/orders.py — Achat de plusieurs billets en une commande (lot 5.5).

Une commande = N billets (un QR chacun) partageant le même payment_ref
(order_id NGSER) et UN seul paiement Orange Money. Un enregistrement Payment
par billet (remboursements et recettes restent calculés billet par billet).
Montant : chaque billet = int(prix + frais) ; total = N × ce montant
→ le montant affiché au fan = montant envoyé à NGSER = somme des Payment.
"""
from datetime import datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from models.event import Event
from models.ticket import Ticket

MAX_PER_ORDER = 5           # billets payants par commande
MAX_PER_ACCOUNT = 10        # billets payants par compte et par événement (anti-revente)
MAX_FREE_PER_ACCOUNT = 3    # billets gratuits par compte et par événement
HELD = ("paye", "paye_cash", "en_attente_om")   # billets qui comptent dans les plafonds
# Seuls les comptes fan achètent des billets (décision CTO 01/11/2026) ; admin : support.
# Organisateurs, agents du scanner, staff : comptes de travail, jamais acheteurs
# (ventes gonflées, « Complet » artificiel, mélange travail / achats).
BUYER_ROLES = ("fan", "admin")
NOT_A_BUYER = "Les billets s'achètent avec un compte fan. Connectez-vous avec votre compte fan (ou créez-en un) pour réserver."


def assert_can_buy(user) -> None:
    if (getattr(user, "role", None) or "") not in BUYER_ROLES:
        raise HTTPException(403, NOT_A_BUYER)


# Billets sans paiement : gratuits (événement gratuit, promo -100 %) et de courtoisie (lot K,
# invitations émises par l'organisateur). Ni commission, ni cagnotte, ni remboursement.
SANS_PAIEMENT = ("gratuit", "courtoisie")
COURTOISIE = "courtoisie"

FIN_VENTES_MIN, FIN_VENTES_MAX = -7 * 24 * 60, 12 * 60   # de 7 jours avant à 12 h après le début


def fermeture_ventes(event: Event):
    """Lot K : heure de fermeture de la billetterie (UTC naïf). Par défaut l'heure de début ;
    l'organisateur peut l'avancer (ex. la veille) ou la reporter jusqu'à 12 h après (vente à l'entrée)."""
    if event.event_date is None:
        return None
    off = getattr(event, "sales_end_offset_min", None) or 0
    off = max(FIN_VENTES_MIN, min(FIN_VENTES_MAX, int(off)))
    return event.event_date + timedelta(minutes=off)


def assert_not_started(event: Event) -> None:
    """Billetterie fermée à l'heure de fermeture des ventes (même règle que la fiche événement)."""
    fin = fermeture_ventes(event)
    if fin is None or fin <= datetime.utcnow():
        raise HTTPException(400, "La billetterie de cet événement est fermée.")


def assert_capacity(event: Event, quantity: int) -> None:
    """Sous verrou lock_event_for_booking : assez de places pour N billets."""
    left = (event.total_seats or 0) - (event.seats_sold or 0)
    if left < quantity:
        if left <= 0:
            raise HTTPException(409, "Plus de places disponibles")
        raise HTTPException(409, "Il ne reste que %d place(s) : réduisez la quantité." % left)


def assert_account_limit(db: Session, user_id: int, event_id: int, quantity: int, limit: int, statuses=HELD) -> None:
    held = db.query(func.count(Ticket.id)).filter(
        Ticket.user_id == user_id, Ticket.event_id == event_id, Ticket.payment_status.in_(statuses)).scalar() or 0
    if held + quantity > limit:
        left = max(0, limit - held)
        if not left:
            raise HTTPException(400, "Vous avez atteint la limite de %d billets pour cet événement." % limit)
        raise HTTPException(400, "Limite de %d billets par personne pour cet événement : vous pouvez encore en prendre %d." % (limit, left))


def unit_total(prix_base: float, buyer_rate: float) -> int:
    """Montant débité pour UN billet (FCFA entiers, même calcul que checkout.html)."""
    return int(prix_base + prix_base * buyer_rate)
