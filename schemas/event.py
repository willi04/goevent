import math
from datetime import datetime, timedelta, timezone
from typing import Optional
from pydantic import BaseModel, Field, field_validator, model_validator
import re

# Rendus tels quels dans les cartes publiques (accueil, événements, fiche) :
# aucun caractère HTML dans la catégorie, aucune sortie d'attribut dans l'URL d'image.
_IMAGE_HTTP = re.compile(r"^https?://[^\s\"'<>`\\]+$")
_IMAGE_DATA = re.compile(r"^data:image/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\r\n]+$")


def _clean_category(v):
    # Liste fermée (lot 5, core/event_categories) : variantes sans accent ramenées
    # au libellé canonique, valeur inconnue refusée (et donc aucun HTML possible).
    if v is None:
        return v
    from core.event_categories import normalize_category
    return normalize_category(v)


class EventCreate(BaseModel):
    title: str = Field(..., min_length=3, max_length=200)
    description: str = Field("", max_length=5000)
    location: str = Field(..., min_length=2, max_length=100)
    category: str = Field("Concert", max_length=50)
    event_date: datetime
    price: float = Field(..., ge=0, le=1000000)
    total_seats: int = Field(..., ge=1, le=100000)
    cover_image_url: Optional[str] = None  # base64 ou URL — pas de max_length
    ticket_tiers: Optional[list] = []
    # Lot K : fin des ventes, minutes par rapport au début (de 7 jours avant à 12 h après)
    sales_end_offset_min: Optional[int] = Field(None, ge=-10080, le=720)

    @field_validator("event_date")
    @classmethod
    def validate_date(cls, v):
        now = datetime.now(timezone.utc)
        if v.tzinfo is None:
            v = v.replace(tzinfo=timezone.utc)
        if v < now:
            raise ValueError("L'événement ne peut pas être dans le passé")
        if v > now + timedelta(days=730):
            raise ValueError("La date est trop lointaine (max 2 ans)")
        return v

    @field_validator("cover_image_url")
    @classmethod
    def validate_image_url(cls, v):
        if v is None:
            return v
        if not (_IMAGE_HTTP.match(v) or _IMAGE_DATA.match(v)):
            raise ValueError("Format image invalide")
        return v

    @field_validator("category")
    @classmethod
    def validate_category(cls, v):
        return _clean_category(v)

    @field_validator("description")
    @classmethod
    def sanitize_description(cls, v):
        from bleach import clean
        return clean(
            v,
            tags=["p", "br", "strong", "em", "u", "a"],
            attributes={"a": ["href"]},
            strip=True,
        )

    @field_validator("ticket_tiers")
    @classmethod
    def validate_tiers(cls, v):
        # JSONB libre avant : tier.name rendu en innerHTML sur event_detail
        # (XSS orga → tous les fans) + price non numérique → 500 à l'achat.
        if not v:
            return []
        if len(v) > 20:
            raise ValueError("20 catégories de billets maximum")
        from bleach import clean
        out, noms = [], set()
        for t in v:
            if not isinstance(t, dict):
                raise ValueError("Catégorie de billet invalide")
            name = clean(str(t.get("name", "")), tags=[], strip=True).strip()[:60]
            if not name:
                raise ValueError("Nom de catégorie obligatoire")
            try:
                price = float(t.get("price", 0))
            except (TypeError, ValueError):
                raise ValueError(f"Prix invalide pour la catégorie {name}")
            if not math.isfinite(price) or price < 0 or price > 1_000_000:   # NaN passait les deux bornes
                raise ValueError(f"Prix hors limites pour la catégorie {name}")
            if name.casefold() in noms:   # même nom = catégorie introuvable à l'achat
                raise ValueError(f"Catégorie en double : {name}")
            noms.add(name.casefold())
            d = {"name": name, "price": price}   # liste blanche (avant : clés libres conservées)
            seats = t.get("seats", t.get("quantity"))
            if seats not in (None, ""):
                try:
                    seats = int(seats)
                except (TypeError, ValueError):
                    raise ValueError(f"Nombre de places invalide pour la catégorie {name}")
                if not 1 <= seats <= 100_000:
                    raise ValueError(f"Nombre de places hors limites pour la catégorie {name}")
                d["seats"] = seats
            per = t.get("per_ticket")
            if per not in (None, "", 1, "1"):
                try:
                    per = int(per)
                except (TypeError, ValueError):
                    raise ValueError(f"Personnes par billet invalide pour la catégorie {name}")
                if not 1 <= per <= 50:
                    raise ValueError(f"Personnes par billet : 1 à 50 ({name})")
                if per > 1:
                    d["per_ticket"] = per
            out.append(d)
        return out

    @model_validator(mode="after")
    def coherence_categories(self):
        # Prix de base = catégorie la moins chère ; capacité = somme des catégories si toutes
        # sont plafonnées (sinon total_seats saisi). Lot F.
        if self.ticket_tiers:
            self.price = min(t["price"] for t in self.ticket_tiers)
            if all("seats" in t for t in self.ticket_tiers):
                total = sum(t["seats"] for t in self.ticket_tiers)
                if total > 100_000:
                    raise ValueError("100 000 places maximum au total")
                self.total_seats = total
        return self


class EventDeactivateIn(BaseModel):
    reason: str = Field(..., min_length=5, max_length=300)
    notify_organizer: bool = False

    @field_validator("reason")
    @classmethod
    def clean_reason(cls, v):
        v = " ".join("".join(ch for ch in v if ord(ch) >= 32).split())
        if len(v) < 5:
            raise ValueError("Motif trop court")
        return v


class EventUpdate(BaseModel):
    # Mêmes bornes que EventCreate : avant, PUT contournait toutes les
    # validations (prix négatif, places ≤ 0, description non nettoyée).
    # is_active RETIRÉ : un orga pouvait réactiver un event dépublié par l'admin.
    # Dépublication orga = DELETE /events/{id}.
    title: Optional[str] = Field(None, min_length=3, max_length=200)
    description: Optional[str] = Field(None, max_length=5000)
    location: Optional[str] = Field(None, min_length=2, max_length=100)
    category: Optional[str] = Field(None, max_length=50)
    event_date: Optional[datetime] = None
    price: Optional[float] = Field(None, ge=0, le=1000000)
    total_seats: Optional[int] = Field(None, ge=1, le=100000)
    cover_image_url: Optional[str] = None
    sales_end_offset_min: Optional[int] = Field(None, ge=-10080, le=720)   # lot K ; 0 = au début

    @field_validator("event_date")
    @classmethod
    def validate_date(cls, v):
        # Avant : aucune borne → date reculée dans le passé, retrait demandé aussitôt (délai de 48 h contourné)
        return EventCreate.validate_date(v) if v is not None else v

    @field_validator("description")
    @classmethod
    def sanitize_description(cls, v):
        return EventCreate.sanitize_description(v) if v is not None else v

    @field_validator("cover_image_url")
    @classmethod
    def validate_image_url(cls, v):
        return EventCreate.validate_image_url(v)

    @field_validator("category")
    @classmethod
    def validate_category(cls, v):
        return _clean_category(v)


class EventRescheduleIn(BaseModel):
    """Report (ou changement de lieu) décidé par l'équipe : seul chemin pour changer la date ou le
    lieu d'un événement qui a des billets vendus. Les acheteurs sont prévenus (politique § 2.2)."""
    event_date: datetime
    location: Optional[str] = Field(None, min_length=2, max_length=100)
    reason: str = Field(..., min_length=5, max_length=300)
    notify_buyers: bool = True

    @field_validator("event_date")
    @classmethod
    def validate_date(cls, v):
        return EventCreate.validate_date(v)

    @field_validator("location")
    @classmethod
    def clean_location(cls, v):
        if v is None:
            return v
        v = " ".join("".join(ch for ch in v if ord(ch) >= 32).split())
        if len(v) < 2:
            raise ValueError("Lieu trop court")
        return v

    @field_validator("reason")
    @classmethod
    def clean_reason(cls, v):
        return EventDeactivateIn.clean_reason(v)
