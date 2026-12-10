"""
utils/serializers.py
Sérialiseurs partagés entre routeurs : transforment les objets SQLAlchemy
en dicts JSON propres et légers pour le frontend.
"""
from datetime import timezone

from core.event_covers import url_publique
from utils.slugs import event_id_to_slug


def utc_iso(dt):
    """Date stockée en UTC naïf → ISO avec fuseau (« +00:00 »).
    Sans fuseau, le navigateur la lisait comme heure locale : 1 h d'avance perdue à Bangui."""
    if dt is None:
        return None
    return (dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)).isoformat()


def _fermeture_iso(e):
    """Lot K : heure de fermeture des ventes (core/orders.fermeture_ventes), ISO UTC."""
    from core.orders import fermeture_ventes
    return utc_iso(fermeture_ventes(e))


def _event_dict(e, include_organizer=True, is_boosted=False):
    """
    Sérialise un Event en dict.
    
    Args:
        e: instance Event SQLAlchemy
        include_organizer: (legacy, conservé pour compat)
        is_boosted: True si l'event a un boost actif (Chantier 17).
                    À renseigner par l'appelant qui a déjà calculé la liste
                    des event_ids boostés en bulk (pas de N+1 ici).
    """
    org = e.organizer_user
    
    # Résolution organizer-safe (ne crashe pas si org_user est None)
    if org:
        organizer_name = org.org_name or org.full_name or "Organisateur"
        organizer_role = org.role or "artiste"
    else:
        organizer_name = "Organisateur supprimé"
        organizer_role = "artiste"
    
    return {
        "id": e.id,
        "title": e.title,
        "description": e.description,
        "slug": event_id_to_slug(e.id),
        "location": e.location,
        "category": e.category,
        "visibility": getattr(e, "visibility", "public") or "public",
        "event_date": utc_iso(e.event_date),
        "price": e.price,
        "total_seats": e.total_seats,
        "seats_available": e.total_seats - e.seats_sold,
        "seats_sold": e.seats_sold,
        "is_sold_out": e.seats_sold >= e.total_seats,
        # Adresse versionnée de l'affiche, jamais l'image elle-même (lot E, core/event_covers)
        "cover_image_url": url_publique(e),
        "is_active": e.is_active,
        "is_demo": bool(getattr(e, "is_demo", False)),
        "sales_paused": bool(getattr(e, "sales_paused", False)),
        "sales_end_offset_min": int(getattr(e, "sales_end_offset_min", None) or 0),   # lot K
        "sales_close_at": _fermeture_iso(e),
        "organizer": organizer_name,
        "organizer_role": organizer_role,
        "organizer_id": e.organizer_id,
        "ticket_tiers": e.ticket_tiers,
        "is_boosted": is_boosted,
    }
