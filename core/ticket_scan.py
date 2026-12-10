"""
core/ticket_scan.py — Contrôle des billets à l'entrée, en ligne et hors ligne (lot G).

Avant : billets contrôlés en ligne uniquement (le hors ligne n'existait que pour les invitations) :
réseau saturé dans la salle = file bloquée. Maintenant, même principe que les invitations :
- l'agent télécharge la liste des billets valables de SON événement : identifiant du billet,
  EMPREINTE SHA-256 du QR (jamais le QR), catégorie, personnes par billet, nom affiché, déjà entré ;
- hors ligne, le scanner compare l'empreinte du QR lu et met les entrées en file ;
- la synchronisation applique la file, idempotente par client_uuid ; un billet déjà entré
  ailleurs = conflit journalisé (ticket_scans.conflict), jamais une 2e entrée.
"""
import hashlib
import uuid as uuidlib
from datetime import datetime, timezone
from typing import Optional


from core.security import log_security_event
from core.tiers import par_billet, trouver
from models.event import Event
from models.ticket import Ticket
from models.ticket_scan import TicketScan
from models.user import User

VALABLES = ("paye", "paye_cash")


def empreinte(qr: str) -> str:
    return hashlib.sha256((qr or "").encode()).hexdigest()


def cid(v) -> Optional[str]:
    try:
        return str(uuidlib.UUID(str(v))) if v else None
    except ValueError:
        return None


def _nom(t: Ticket) -> str:
    if t.holder_label:
        return t.holder_label
    return (t.owner.full_name if t.owner else None) or "Client"


def details(t: Ticket, ev: Event) -> dict:
    """Ce que l'agent doit voir pour laisser entrer : catégorie (VIP ≠ Standard), personnes,
    « Pour : … »."""
    tier = trouver(ev, t.tier_name) if ev else None
    return {"ticket_id": t.id, "tier_name": t.tier_name, "per_ticket": par_billet(tier) if tier else 1,
            "holder": t.holder_label, "buyer": (t.owner.full_name if t.owner else None), "name": _nom(t),
            "invitation": t.payment_method == "courtoisie"}   # lot K : invitation de l'organisateur


def liste_hors_ligne(db, ev: Event) -> dict:
    tickets = (db.query(Ticket).filter(Ticket.event_id == ev.id, Ticket.payment_status.in_(VALABLES))
               .order_by(Ticket.id).all())
    owners = {u.id: u for u in db.query(User).filter(User.id.in_({t.user_id for t in tickets})).all()} if tickets else {}
    out = []
    for t in tickets:
        tier = trouver(ev, t.tier_name)
        owner = owners.get(t.user_id)
        out.append({"i": t.id, "h": empreinte(t.qr_hash), "u": bool(t.is_used), "t": t.tier_name,
                    "p": par_billet(tier) if tier else 1, "c": 1 if t.payment_method == "courtoisie" else 0,
                    "n": t.holder_label or (owner.full_name if owner else None) or "Client"})
    return {"event": {"id": ev.id, "title": ev.title, "date": ev.event_date.isoformat() + "Z" if ev.event_date else None},
            "generated_at": datetime.utcnow().isoformat() + "Z", "tickets": out}


def _naive(at) -> datetime:
    try:
        d = datetime.fromisoformat(str(at).replace("Z", "+00:00"))
        return d.astimezone(timezone.utc).replace(tzinfo=None) if d.tzinfo else d
    except (TypeError, ValueError):
        return datetime.utcnow()


def synchroniser(db, user: User, device_id: Optional[str], items: list, can_operate, request=None) -> list:
    """Applique les entrées faites hors ligne. Idempotent (client_uuid)."""
    results = []
    dev = (device_id or "")[:64] or None
    for it in items:
        raw = str(it.get("uuid") or "")
        c = cid(raw)
        if not c:
            results.append({"uuid": raw, "status": "invalid"}); continue
        if db.query(TicketScan.id).filter(TicketScan.client_uuid == c).first():
            results.append({"uuid": raw, "status": "duplicate"}); continue
        try:
            tid = int(it.get("i"))
        except (TypeError, ValueError):
            results.append({"uuid": raw, "status": "unknown"}); continue
        t = db.query(Ticket).filter(Ticket.id == tid).with_for_update().first()
        if not t or empreinte(t.qr_hash) != str(it.get("h") or ""):
            db.rollback()
            results.append({"uuid": raw, "status": "unknown"}); continue
        if not can_operate(user, t.event):
            db.rollback()
            results.append({"uuid": raw, "status": "forbidden"}); continue
        at = _naive(it.get("at"))
        base = dict(ticket_id=t.id, event_id=t.event_id, client_uuid=c, scanned_at=at, by_user_id=user.id,
                    device_id=dev, source="offline")
        if t.payment_status not in VALABLES:
            db.add(TicketScan(conflict=True, reason="billet non valable (%s)" % t.payment_status, **base))
            status = "conflict"
        elif t.is_used:
            db.add(TicketScan(conflict=True, reason="déjà entré à %s" % (t.used_at.strftime("%H:%M") if t.used_at else "?"),
                              **base))
            status = "conflict"
        else:
            t.is_used, t.used_at = True, at
            db.add(TicketScan(**base))
            status = "ok"
        db.commit()
        results.append({"uuid": raw, "status": status})
    if items:
        log_security_event(db, "ticket_offline_sync", request, user.id, "%d entrées, %d conflits (appareil %s)" % (
            len(items), sum(1 for r in results if r["status"] == "conflict"), (dev or "?")[:20]))
    return results
