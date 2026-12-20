"""
api/dashboard.py
Tableau de bord du fan : ses billets payés, total réellement dépensé,
événements à venir.
"""
from datetime import datetime

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session, joinedload

from core.database import get_db
from core.security import get_current_user
from models.ticket import Ticket
from models.user import User
from utils.serializers import utc_iso

router = APIRouter()
PAYES = ("paye", "paye_cash")


@router.get("/dashboard/stats")
def dashboard_stats(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Lot M1 : prix réellement payé (gratuit = 0, promo déduite, cf. /tickets/my), billets les plus
    récents d'abord. Avant : prix catalogue de l'événement (un billet gratuit comptait comme payé),
    liste non triée, statut « reservation_cash » supprimé en oct. 2026."""
    from api.tickets import _prix_paye
    tickets = (
        db.query(Ticket).options(joinedload(Ticket.event))
        .filter(Ticket.user_id == current_user.id, Ticket.payment_status.in_(PAYES),
                Ticket.payment_method != "courtoisie")          # invitations émises par un organisateur
        .order_by(Ticket.purchased_at.desc(), Ticket.id.desc())
        .all()
    )
    now = datetime.utcnow()
    upcoming = [t for t in tickets
                if t.event and t.event.event_date and t.event.event_date >= now and not t.is_used]
    return {
        "total_tickets": len(tickets),
        "upcoming_events": len({t.event_id for t in upcoming}),
        "total_spend": int(round(sum(_prix_paye(t) for t in tickets))),
        "tickets": [{
            "ticket_id": t.id,
            "event_title": t.event.title if t.event else "",
            "event_date": utc_iso(t.event.event_date) if t.event else None,
            "event_location": t.event.location if t.event else "",
            "price": _prix_paye(t),
            "tier_name": t.tier_name,
            "is_used": t.is_used,
            "payment_status": t.payment_status,
            "payment_method": t.payment_method,
        } for t in tickets[:5]],
    }
