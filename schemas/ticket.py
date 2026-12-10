from typing import List, Optional
from pydantic import BaseModel, Field


class TicketTier(BaseModel):
    name: str
    price: float
    seats: int


class BuyTicket(BaseModel):
    event_id: int


class ScanTicket(BaseModel):
    qr_data: str = Field(..., max_length=500)
    count: Optional[int] = Field(None, ge=1, le=20)   # invitations : personnes qui entrent avec ce pass
    # invitations : identifiant unique de la tentative (généré par le scanner). Si la
    # réponse se perd (réseau lent) et que le scanner bascule hors ligne, la synchro
    # réutilise le même identifiant → aucune double entrée comptée.
    client_uuid: Optional[str] = Field(None, max_length=40)
    # invitations à séances : l'agent a accepté le retour d'une personne déjà entrée dans la séance
    reentry: bool = False
    # Lot I : événement ouvert dans le scanner. Un organisateur contrôle TOUS ses événements :
    # sans ce champ, à l'entrée du concert A il pouvait valider (et brûler) un billet de sa soirée B.
    event_id: Optional[int] = None


class TicketSyncItem(BaseModel):
    """Entrée faite hors ligne (lot G) : billet (id + empreinte du QR lu), heure du téléphone."""
    uuid: str = Field(..., max_length=40)
    i: int
    h: str = Field(..., max_length=64)
    at: Optional[str] = Field(None, max_length=40)


class TicketSyncIn(BaseModel):
    device_id: Optional[str] = Field(None, max_length=64)
    items: List[TicketSyncItem] = Field(..., max_length=500)


class CashReservation(BaseModel):
    event_id: int
    tier_name: Optional[str] = None
    email: Optional[str] = None
    promo_code: Optional[str] = None
    quantity: int = Field(1, ge=1, le=3)   # billets gratuits : 3 par compte et par événement


class HolderIn(BaseModel):
    holder_label: Optional[str] = Field(None, max_length=40)
