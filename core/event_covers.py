"""
core/event_covers.py — Affiches des événements publics (lot E).

Avant : l'affiche (base64 brute, jusqu'à 2,8 Mo en prod, sans plafond) partait dans CHAQUE
réponse de liste (/events jusqu'à 50 événements, /organizer/stats…) : accueil à plusieurs
dizaines de Mo en 3G.
Maintenant :
- à l'enregistrement (POST/PUT /events), une image envoyée est contrôlée puis ré-encodée en
  JPEG par Pillow (core/invitation_media.normalize_upload : formats JPEG/PNG/WebP, 4 Mo et
  30 Mpx maximum, plus grand côté 1600 px, métadonnées retirées) ;
- les réponses JSON ne portent plus l'image mais son adresse versionnée
  GET /events/{id}/cover.jpg?v=<empreinte> (immuable : navigateur et Cloudflare la gardent) ;
- une URL https (images externes) est renvoyée telle quelle.
"""
import base64
import binascii
import hashlib
import re
from collections import OrderedDict
from typing import Optional, Tuple

from core.config import settings

_DATA = re.compile(r"^data:image/(jpeg|jpg|png|webp|gif);base64,([A-Za-z0-9+/=\s]+)$")
_MIME = {"jpeg": "image/jpeg", "jpg": "image/jpeg", "png": "image/png", "webp": "image/webp", "gif": "image/gif"}
_cache: "OrderedDict[str, Tuple[bytes, str]]" = OrderedDict()
_CACHE_MAX = 64


def est_integree(v: Optional[str]) -> bool:
    return bool(v) and v.startswith("data:")


def version(v: str) -> str:
    return hashlib.sha256(v.encode()).hexdigest()[:12]


def url_publique(e) -> str:
    """Valeur de cover_image_url dans les réponses JSON : adresse versionnée ou URL externe."""
    v = e.cover_image_url or ""
    if not est_integree(v):
        return v
    return "%s/events/%d/cover.jpg?v=%s" % (settings.PUBLIC_API_URL.rstrip("/"), e.id, version(v))


def normaliser(v: Optional[str]) -> Optional[str]:
    """Image envoyée (data URL) → JPEG contrôlé et ré-encodé, encore en data URL pour la colonne.
    URL externe ou vide : inchangée. 400 si l'image est refusée."""
    if not est_integree(v):
        return v
    from core.invitation_media import normalize_upload
    jpeg, _, _, _ = normalize_upload(v)
    return "data:image/jpeg;base64," + base64.b64encode(jpeg).decode()


def octets(v: str) -> Optional[Tuple[bytes, str]]:
    """Image stockée → (octets, type MIME), mémoire : 64 dernières. None si illisible."""
    cle = version(v)
    if cle in _cache:
        _cache.move_to_end(cle)
        return _cache[cle]
    m = _DATA.match(v)
    if not m:
        return None
    try:
        data = base64.b64decode(re.sub(r"\s", "", m.group(2)), validate=True)
    except (binascii.Error, ValueError):
        return None
    _cache[cle] = (data, _MIME[m.group(1)])
    if len(_cache) > _CACHE_MAX:
        _cache.popitem(last=False)
    return _cache[cle]
