"""
api/agent.py
Routeur agent : événement assigné (pour l'écran de scan) et autodestruction
du compte agent (désactivation si historique cash, suppression sinon).
"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from core.database import get_db
from core.security import get_current_user, log_security_event
from core.auth_sessions import revoke_all
from core.scan_events import evenements_controlables, resume
from models.event import Event
from models.ticket import Ticket
from models.user import User

router = APIRouter()


@router.get("/agent/current-event")
def get_agent_event(event_id: int | None = None, db: Session = Depends(get_db),
                    current_user: User = Depends(get_current_user)):
    """Événement ouvert dans le scanner.
    Agent : son événement (agent_event_id), sans choix.
    Organisateur (lot I) : ?event_id d'un de SES événements, sinon l'événement en cours ou le plus
    proche à venir (core/scan_events) ; « events » alimente le sélecteur du scanner. Avant : son
    dernier événement CRÉÉ, donc souvent pas celui du soir (liste hors ligne fausse)."""
    if current_user.role == "agent" and current_user.agent_event_id:
        event = db.query(Event).filter(Event.id == current_user.agent_event_id).first()
        if event:
            return {"event_name": event.title,
                    "event_id": event.id,
                    # private = invitations : le scanner propose le mode hors ligne
                    "visibility": event.visibility,
                    "can_switch": False}

    if current_user.role in ("organizer", "organisation"):
        liste = evenements_controlables(db, current_user.id)
        event = None
        if event_id is not None:
            # Un de ses événements, même hors liste (test d'un événement passé) ; jamais celui d'un autre
            event = db.query(Event).filter(Event.id == event_id, Event.organizer_id == current_user.id).first()
            if event is None:
                raise HTTPException(status_code=404, detail="Événement introuvable")
        elif liste:
            event = liste[0]
        base = {"can_switch": True, "events": [resume(e) for e in liste]}
        if event:
            return {**base, "event_name": event.title, "event_id": event.id,
                    "visibility": event.visibility}
        return {**base, "event_name": "Contrôle des billets", "event_id": None}

    return {"event_name": "Contrôle des billets"}


@router.delete("/agent/delete-account")
def delete_agent_account(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """
    Désactive le compte agent (déconnexion permanente).
    On ne supprime PAS le compte s'il a un historique cash, pour préserver la traçabilité.
    """
    if current_user.role != "agent":
        raise HTTPException(status_code=403, detail="Seuls les agents peuvent être supprimés ainsi.")

    has_cash_history = db.query(Ticket).filter(
        Ticket.cash_collected_by == current_user.id
    ).first() is not None

    if has_cash_history:
        current_user.is_active = False
        current_user.agent_event_id = None
        db.commit()
        revoke_all(db, current_user.id, "deactivated")
        log_security_event(db, "agent_deactivated", None, current_user.id,
                           f"Agent {current_user.full_name} désactivé (historique préservé)")
        return {"message": "Compte agent désactivé. Historique conservé pour la traçabilité."}
    else:
        db.delete(current_user)
        db.commit()
        return {"message": "Compte agent supprimé définitivement."}
