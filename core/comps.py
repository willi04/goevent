"""
core/comps.py
Billets de courtoisie (lot K) : invitations émises par l'organisateur (presse, partenaires,
artistes), sans paiement. Un billet par personne (« Pour : nom »), qui occupe une place (et la
place de sa catégorie), contrôlé au scanner comme les autres. Ni commission, ni cagnotte, ni
remboursement (payment_method « courtoisie », core/orders.SANS_PAIEMENT).

Plafond par événement : max(COURTOISIE_MIN, COURTOISIE_PCT % des places). L'organisateur en reste
propriétaire et transmet le lien du billet (/ticket_view.html?qr_hash=…) à chaque invité.
"""
import uuid
from datetime import datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from core.config import settings
from core.orders import COURTOISIE, assert_capacity
from core.scan_events import SCAN_FENETRE_HEURES
from core.tiers import assert_places_categorie, exiger_categorie
from models.event import Event
from models.partner import CancellationRequest
from models.ticket import Ticket

LIEN = "https://goevent.africa/ticket_view.html?qr_hash="


def plafond(event) -> int:
    return max(settings.COURTOISIE_MIN, (int(event.total_seats or 0) * settings.COURTOISIE_PCT) // 100)


def emises(db: Session, event_id: int) -> int:
    return db.query(func.count(Ticket.id)).filter(Ticket.event_id == event_id, Ticket.payment_method == COURTOISIE,
                                                  Ticket.payment_status == "paye").scalar() or 0


def evenement(db: Session, event_id: int, organizer_id: int, lock: bool = False) -> Event:
    q = db.query(Event).filter(Event.id == event_id, Event.organizer_id == organizer_id)
    ev = (q.with_for_update() if lock else q).first()
    if not ev:
        raise HTTPException(404, "Événement introuvable")
    return ev


def controler(db: Session, ev: Event) -> None:
    if not ev.is_active or ev.is_demo or ev.visibility == "private":
        raise HTTPException(409, "Événement retiré, d'exemple ou privé : pas d'invitation de courtoisie.")
    if db.query(CancellationRequest.id).filter(CancellationRequest.event_id == ev.id,
                                               CancellationRequest.status == "traite").first():
        raise HTTPException(409, "Événement annulé : pas d'invitation.")
    if ev.event_date and ev.event_date + timedelta(hours=SCAN_FENETRE_HEURES) <= datetime.utcnow():
        raise HTTPException(409, "Événement terminé : pas d'invitation.")


def emettre(db: Session, ev: Event, organizer_id: int, noms: list, tier_name: str | None) -> list:
    """Sous verrou de l'événement. Renvoie les billets créés (non commités)."""
    controler(db, ev)
    n = len(noms)
    deja = emises(db, ev.id)
    cap = plafond(ev)
    if deja + n > cap:
        raise HTTPException(409, "Plafond d'invitations atteint pour cet événement : %d au plus (%d déjà émises)."
                            % (cap, deja))
    assert_capacity(ev, n)
    tier = exiger_categorie(ev, tier_name)
    if tier:
        assert_places_categorie(db, ev, tier, n)
    ref = "INV%d-%s" % (ev.id, uuid.uuid4().hex[:10].upper())
    billets = []
    for nom in noms:
        t = Ticket(event_id=ev.id, user_id=organizer_id, payment_status="paye", payment_method=COURTOISIE,
                   payment_ref=ref, cash_amount=0, tier_name=tier.get("name") if tier else None,
                   holder_label=nom)
        db.add(t)
        billets.append(t)
    ev.seats_sold = (ev.seats_sold or 0) + n
    return billets


def vue(t: Ticket) -> dict:
    return {"id": t.id, "holder": t.holder_label, "tier_name": t.tier_name, "status": t.payment_status,
            "is_used": bool(t.is_used), "link": LIEN + t.qr_hash if t.payment_status == "paye" else None,
            "created_at": t.purchased_at.isoformat() + "Z" if t.purchased_at else None}
