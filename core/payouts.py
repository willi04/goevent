"""
core/payouts.py
Règles des retraits organisateur, partagées par la demande (api/organizer.py) et la
validation admin (api/admin.py) : le montant est TOUJOURS recalculé côté serveur.

⚠️ ZONE FINANCIÈRE — argent sortant.
"""
import math
from datetime import datetime, timedelta

from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from models.payment import Payment, PayoutRequest
from models.ticket import Ticket

# Décision CTO (29/11/2026) : retrait possible 48 h après la date de l'événement (réclamations,
# annulation de dernière minute). Avant : à tout moment, la règle du front était neutralisée.
PAYOUT_DELAY_HOURS = 48
# Demandes qui consomment la cagnotte (un « annule » la rend)
ACTIVE_PAYOUT_STATUSES = ("en_attente", "en_cours", "paye")


def montant_fini(value) -> float | None:
    """Nombre fini, sinon None (NaN / infini / illisible)."""
    try:
        v = float(value)
    except (TypeError, ValueError):
        return None
    return v if math.isfinite(v) else None


def cagnotte_retirable(db: Session, event_id: int) -> float:
    """
    Somme reversable par GoEvent à l'orga = encaissements ÉLECTRONIQUES uniquement.
    Le cash (paye_cash) est physiquement dans la poche de l'orga/agent : l'inclure
    ici = GoEvent reverse par OM de l'argent qu'il n'a jamais reçu (double paiement).
    """
    return db.query(func.sum(Payment.organizer_amount)).join(
        Ticket, Payment.ticket_id == Ticket.id
    ).filter(
        Ticket.event_id == event_id,
        Payment.status == "completed",
        or_(Ticket.payment_method.is_(None), Ticket.payment_method.notin_(("cash", "gratuit"))),
    ).scalar() or 0.0


def cagnottes_retirables(db: Session, event_ids) -> dict:
    """Même calcul que cagnotte_retirable pour plusieurs événements, en UNE requête (stats orga)."""
    ids = list(event_ids)
    if not ids:
        return {}
    rows = db.query(Ticket.event_id, func.sum(Payment.organizer_amount)).join(
        Ticket, Payment.ticket_id == Ticket.id
    ).filter(
        Ticket.event_id.in_(ids),
        Payment.status == "completed",
        or_(Ticket.payment_method.is_(None), Ticket.payment_method.notin_(("cash", "gratuit"))),
    ).group_by(Ticket.event_id).all()
    out = {i: 0.0 for i in ids}
    out.update({eid: float(total or 0) for eid, total in rows})
    return out


def deja_engage(db: Session, event_id: int, exclude_id: int | None = None) -> float:
    """Montants déjà demandés / en vol / versés. Une valeur non finie (ancienne demande corrompue)
    rend le calcul impossible : None, et l'appelant refuse (fail-closed)."""
    q = db.query(PayoutRequest.amount).filter(
        PayoutRequest.event_id == event_id,
        PayoutRequest.status.in_(ACTIVE_PAYOUT_STATUSES),
    )
    if exclude_id is not None:
        q = q.filter(PayoutRequest.id != exclude_id)
    total = 0.0
    for (amount,) in q.all():
        v = montant_fini(amount)
        if v is None:
            return None
        total += v
    return total


def retrait_ouvert_le(event) -> datetime | None:
    """Date (UTC) à partir de laquelle le retrait est possible ; None si l'événement n'a pas de date."""
    if not event or not event.event_date:
        return None
    return event.event_date + timedelta(hours=PAYOUT_DELAY_HOURS)


def disponible(db: Session, event, exclude_id: int | None = None) -> float | None:
    """Montant retirable maintenant (≥ 0, arrondi au FCFA inférieur), None si incalculable."""
    engage = deja_engage(db, event.id, exclude_id)
    cagnotte = montant_fini(cagnotte_retirable(db, event.id))
    if engage is None or cagnotte is None:
        return None
    return max(0.0, math.floor(cagnotte - engage))


def controle_retrait(db: Session, event, exclude_id: int | None = None) -> tuple[float, str | None]:
    """(montant disponible, motif de refus ou None). Utilisé à la demande ET à la validation."""
    if event is None:
        return 0.0, "Événement introuvable"
    # Annulé (demande traitée) : les fonds vont aux remboursements. Un événement seulement retiré du
    # site par l'équipe (is_active = False, billets toujours valables) reste payable.
    from models.partner import CancellationRequest
    if db.query(CancellationRequest.id).filter(CancellationRequest.event_id == event.id,
                                               CancellationRequest.status == "traite").first():
        return 0.0, "Événement annulé : les fonds servent aux remboursements."
    ouvre = retrait_ouvert_le(event)
    if ouvre is None:
        return 0.0, "Date de l'événement inconnue : retrait impossible."
    if datetime.utcnow() < ouvre:
        return 0.0, ("Retrait possible %d h après l'événement, à partir du %s (UTC)."
                     % (PAYOUT_DELAY_HOURS, ouvre.strftime("%d/%m/%Y %H:%M")))
    dispo = disponible(db, event, exclude_id)
    if dispo is None:
        return 0.0, "Montant incalculable (demande antérieure illisible) : contactez le support."
    if dispo <= 0:
        return 0.0, "Vous avez déjà retiré la totalité de votre cagnotte."
    return dispo, None
