"""
core/event_report.py
Lot M2 : détail d'un événement pour l'organisateur.
- ventes par catégorie (billets payés / gratuits / invitations / en cours, capacité, ventes) ;
- entrées : billets scannés sur billets valides (jour J, rafraîchi à la demande) ;
- relevé de ventes CSV (comptabilité, litiges) : une ligne par billet, sans donnée personnelle
  des acheteurs (les contacts passent par l'export Audience, avec son engagement).

Mêmes règles de montants que core/payouts.finances : brut = Payment.base_price des paiements
« completed », part de l'organisateur = Payment.organizer_amount.
"""
import csv
import io
from datetime import datetime, timedelta

from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from core.tiers import par_billet, plafond
from models.payment import Payment
from models.ticket import Ticket

PAYES = ("paye", "paye_cash")
SANS_PAIEMENT = ("gratuit", "courtoisie")
BANGUI = timedelta(hours=1)          # UTC+1 toute l'année


def _type(meth):
    return "gratuits" if meth == "gratuit" else "invitations" if meth == "courtoisie" else "payes"


def details(db: Session, events) -> dict:
    """{event_id: {"tiers": [...], "checkin": {...}}} en 3 requêtes groupées."""
    ids = [e.id for e in events]
    if not ids:
        return {}
    comptes = {}
    for eid, tier, st, meth, used, n in db.query(
            Ticket.event_id, Ticket.tier_name, Ticket.payment_status, Ticket.payment_method, Ticket.is_used,
            func.count(Ticket.id)).filter(Ticket.event_id.in_(ids)).group_by(
            Ticket.event_id, Ticket.tier_name, Ticket.payment_status, Ticket.payment_method, Ticket.is_used).all():
        c = comptes.setdefault(eid, {}).setdefault(tier or "", {"payes": 0, "gratuits": 0, "invitations": 0,
                                                               "en_cours": 0, "scannes": 0})
        if st in PAYES:
            c[_type(meth)] += n
            if used:
                c["scannes"] += n
        elif st == "en_attente_om":
            c["en_cours"] += n
    ventes = {}
    for eid, tier, brut in db.query(Ticket.event_id, Ticket.tier_name, func.sum(Payment.base_price)).join(
            Ticket, Payment.ticket_id == Ticket.id).filter(
            Ticket.event_id.in_(ids), Payment.status == "completed",
            or_(Ticket.payment_method.is_(None), Ticket.payment_method.notin_(("cash",) + SANS_PAIEMENT)),
    ).group_by(Ticket.event_id, Ticket.tier_name).all():
        ventes[(eid, tier or "")] = round(float(brut or 0))
    dernier = dict(db.query(Ticket.event_id, func.max(Ticket.used_at)).filter(
        Ticket.event_id.in_(ids), Ticket.is_used.is_(True)).group_by(Ticket.event_id).all())

    out = {}
    for e in events:
        c = comptes.get(e.id, {})
        tiers = []
        noms = [t.get("name") for t in (e.ticket_tiers or []) if t.get("name")]
        for t in (e.ticket_tiers or []):
            nom = t.get("name")
            if not nom:
                continue
            x = c.get(nom, {})
            tiers.append({"name": nom, "price": t.get("price") or 0, "seats": plafond(t), "per_ticket": par_billet(t),
                          "paid": x.get("payes", 0), "free": x.get("gratuits", 0), "comp": x.get("invitations", 0),
                          "pending": x.get("en_cours", 0), "gross_fcfa": ventes.get((e.id, nom), 0)})
        # Billets sans catégorie (événement à tarif unique, ou catégorie renommée depuis l'achat)
        autres = {k: v for k, v in c.items() if k not in noms}
        if autres:
            somme = lambda f: sum(v.get(f, 0) for v in autres.values())
            if somme("payes") or somme("gratuits") or somme("invitations") or somme("en_cours"):
                tiers.append({"name": None if not noms else "Autres", "price": e.price or 0,
                              "seats": None if noms else e.total_seats, "per_ticket": 1,
                              "paid": somme("payes"), "free": somme("gratuits"), "comp": somme("invitations"),
                              "pending": somme("en_cours"),
                              "gross_fcfa": sum(v for (eid, k), v in ventes.items() if eid == e.id and k not in noms)})
        valides = sum(v.get("payes", 0) + v.get("gratuits", 0) + v.get("invitations", 0) for v in c.values())
        scannes = sum(v.get("scannes", 0) for v in c.values())
        d = dernier.get(e.id)
        out[e.id] = {"tiers": tiers, "checkin": {"scanned": scannes, "valid": valides,
                                                 "last_scan_at": (d.isoformat() + "+00:00") if d else None}}
    return out


def _cellule(v):
    """Pas de formule dans le tableur : titre ou catégorie saisis par un tiers (« =HYPERLINK… »)."""
    s = "" if v is None else str(v)
    return "'" + s if s[:1] in ("=", "+", "-", "@", "\t", "\r") else s


def _local(dt):
    return (dt + BANGUI).strftime("%d/%m/%Y %H:%M") if dt else ""


STATUTS = {"paye": "Valide", "paye_cash": "Valide", "annule": "Annulé",
           "annule_rembourse_en_attente": "Annulé, remboursement en cours", "annule_rembourse": "Annulé, remboursé"}


def releve_csv(db: Session, event, f: dict, organisateur: str) -> str:
    """Relevé de ventes d'un événement : en-tête récapitulatif puis une ligne par billet délivré
    (payé, gratuit, invitation, annulé). Séparateur « ; » et BOM : ouverture directe dans Excel (fr)."""
    tickets = (db.query(Ticket).filter(Ticket.event_id == event.id, Ticket.payment_status.in_(tuple(STATUTS)))
               .order_by(Ticket.purchased_at, Ticket.id).all())
    pays = {p.ticket_id: p for p in db.query(Payment).filter(
        Payment.ticket_id.in_([t.id for t in tickets] or [0])).order_by(Payment.id).all()}
    buf = io.StringIO()
    buf.write("\ufeff")
    w = csv.writer(buf, delimiter=";", quoting=csv.QUOTE_MINIMAL, lineterminator="\r\n")
    w.writerow(["Relevé de ventes GoEvent"])
    w.writerow(["Événement", _cellule(event.title)])
    w.writerow(["Date de l'événement", _local(event.event_date)])
    w.writerow(["Lieu", _cellule(event.location)])
    w.writerow(["Organisateur", _cellule(organisateur)])
    w.writerow(["Généré le", _local(datetime.utcnow()) + " (heure de Bangui)"])
    w.writerow([])
    for lib, cle in (("Billets payés", "tickets_paid"), ("Billets gratuits", "tickets_free"),
                     ("Invitations", "tickets_comp")):
        w.writerow([lib, f.get(cle, 0)])
    for lib, cle in (("Ventes (prix des billets, FCFA)", "gross_fcfa"), ("Commission GoEvent (FCFA)", "organizer_fee_fcfa"),
                     ("Votre part (FCFA)", "net_fcfa"), ("Déjà versé (FCFA)", "paid_out_fcfa"),
                     ("Retrait en cours (FCFA)", "in_progress_fcfa"), ("Disponible au retrait (FCFA)", "available_fcfa")):
        w.writerow([lib, int(f.get(cle) or 0)])
    w.writerow(["Frais de service payés par les acheteurs : non inclus (revenu GoEvent)."])
    w.writerow([])
    w.writerow(["Billet n°", "Date d'achat", "Commande", "Catégorie", "Type", "Prix du billet (FCFA)",
                "Commission (FCFA)", "Votre part (FCFA)", "Statut", "Entrée"])
    for t in tickets:
        p = pays.get(t.id)
        sans = t.payment_method in SANS_PAIEMENT
        brut = 0 if sans or not p else round(float(p.base_price or 0))
        part = 0 if sans or not p else round(float(p.organizer_amount or 0))
        compte = bool(p and p.status == "completed") and not sans      # compté dans « Votre part »
        w.writerow([
            t.id, _local(t.purchased_at), _cellule(t.payment_ref), _cellule(t.tier_name or ""),
            "Gratuit" if t.payment_method == "gratuit" else "Invitation" if t.payment_method == "courtoisie" else "Payé en ligne",
            brut, (brut - part) if compte else 0, part if compte else 0,
            STATUTS.get(t.payment_status, t.payment_status),
            ("Oui, " + _local(t.used_at)) if t.is_used and t.used_at else ("Oui" if t.is_used else "Non"),
        ])
    return buf.getvalue()
