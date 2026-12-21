"""schemas/audience.py — Pydantic v2 (Chantier 19.B)"""
from datetime import datetime
from typing import Dict, List, Optional
from pydantic import BaseModel


class AudienceContactOut(BaseModel):
    """1 ligne de la vue audience (1 ticket = 1 ligne)."""
    ticket_id: int
    user_id: int
    nom: str
    telephone: Optional[str]
    email: Optional[str]
    event_id: int
    event_titre: str
    event_date: Optional[datetime]
    categorie: Optional[str]
    prix_paye_fcfa: float
    statut: str
    methode_paiement: Optional[str]
    date_achat: datetime
    segments: List[str]


class AudienceEventRef(BaseModel):
    event_id: int
    titre: str
    nb_billets: int


class AudiencePersonOut(BaseModel):
    """Vue « par contact » : une ligne par acheteur, ses billets regroupés (filtres appliqués)."""
    user_id: int
    nom: str
    telephone: Optional[str]
    email: Optional[str]
    nb_billets: int
    nb_payes: int
    nb_evenements: int
    total_paye_fcfa: float
    dernier_achat: Optional[datetime]
    evenements: List[AudienceEventRef]      # du plus récent au plus ancien, 5 au plus
    categories: List[str]
    statuts: Dict[str, int]
    segments: List[str]


class AudiencePersonListOut(BaseModel):
    contacts: List[AudiencePersonOut]
    total: int
    offset: int
    limit: int
    has_more: bool


class AudienceListOut(BaseModel):
    """Réponse paginée pour le listing audience."""
    contacts: List[AudienceContactOut]
    total: int
    offset: int
    limit: int
    has_more: bool


class SegmentStatsOut(BaseModel):
    """Stats globales des 3 segments."""
    recurrent: int
    premium: int
    dormant: int
    total_unique_buyers: int


class AudienceStatsOut(BaseModel):
    """Stats globales audience (header de la page)."""
    total_contacts: int
    total_ca_fcfa: float
    nb_events: int
    segments: SegmentStatsOut
