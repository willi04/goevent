"""
core/scan_events.py
Événement ouvert dans le scanner (lot I) et cible d'un agent.

Un agent est rattaché à UN événement (users.agent_event_id), posé par l'organisateur propriétaire.
Un organisateur en a plusieurs : avant le lot I, /agent/current-event prenait son DERNIER CRÉÉ
(Event.id desc) ; le soir d'un concert créé avant une autre soirée, le scanner ouvrait la mauvaise
(liste hors ligne et compteurs faux). Désormais : l'événement en cours ou le plus proche à venir,
avec choix possible (?event_id) parmi ses événements contrôlables.

Contrôlable = pas un exemple, pas annulé, pas terminé depuis plus de SCAN_FENETRE_HEURES
(invitations privées comprises : l'organisateur propriétaire y contrôle aussi les entrées). Les
agents d'invitations restent posés par GoEvent (refus_cible_agent).
"""
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from models.event import Event
from models.partner import CancellationRequest

SCAN_FENETRE_HEURES = 12     # un événement reste « en cours » 12 h après son heure de début


def _annules(db: Session):
    return db.query(CancellationRequest.event_id).filter(CancellationRequest.status == "traite")


def evenements_controlables(db: Session, organizer_id: int, limite: int = 20) -> list:
    """Événements de l'organisateur encore contrôlables, du plus proche au plus lointain."""
    depuis = datetime.utcnow() - timedelta(hours=SCAN_FENETRE_HEURES)
    return db.query(Event).filter(
        Event.organizer_id == organizer_id,
        Event.event_date.isnot(None),
        Event.event_date >= depuis,
        Event.is_demo.isnot(True),
        Event.id.notin_(_annules(db)),
    ).order_by(Event.event_date.asc(), Event.id.asc()).limit(limite).all()


def refus_cible_agent(db: Session, event) -> str | None:
    """Motif de refus pour rattacher un agent à cet événement (création ou réaffectation), sinon None."""
    if event.visibility == "private":
        return "Invitations privées : les agents sont posés par GoEvent."
    if getattr(event, "is_demo", False):
        return "Événement d'exemple : pas d'agent."
    if db.query(CancellationRequest.id).filter(CancellationRequest.event_id == event.id,
                                               CancellationRequest.status == "traite").first():
        return "Événement annulé : pas d'agent."
    if event.event_date and event.event_date < datetime.utcnow() - timedelta(hours=SCAN_FENETRE_HEURES):
        return "Événement terminé : choisissez un événement à venir."
    return None


def resume(e) -> dict:
    return {"id": e.id, "title": e.title,
            "event_date": e.event_date.isoformat() + "Z" if e.event_date else None,
            "location": e.location}
