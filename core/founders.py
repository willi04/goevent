"""Offre fondateurs (lot D) : taux de commission organisateur d'un événement.

Seul point de lecture du taux à l'achat (api/payments.py). 0 % si l'événement porte l'offre
fondateur (models/founder.py), sinon COMMISSION_ORGANIZER_RATE (7 %, engage les CGU)."""
from core.config import COMMISSION_ORGANIZER_RATE
from models.founder import FounderOffer


def taux_organisateur(db, event_id: int) -> float:
    if db.query(FounderOffer.id).filter(FounderOffer.event_id == event_id).first():
        return 0.0
    return COMMISSION_ORGANIZER_RATE


def evenements_fondateurs(db, event_ids) -> set:
    """Ids des événements (parmi event_ids) qui portent l'offre : une requête."""
    if not event_ids:
        return set()
    return {r[0] for r in db.query(FounderOffer.event_id).filter(FounderOffer.event_id.in_(list(event_ids))).all()}
