"""Journal des entrées billetterie (lot G) : une ligne par tentative validée ou en conflit.

client_uuid (unique) : identifiant de la tentative généré par le scanner. Il rend idempotents
le renvoi d'un scan en ligne dont la réponse s'est perdue et la synchronisation des entrées
faites hors ligne. Table neuve : create_all au boot (aucun ALTER sur tickets)."""
from datetime import datetime

from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String

from core.database import Base


class TicketScan(Base):
    __tablename__ = "ticket_scans"

    id          = Column(Integer, primary_key=True)
    ticket_id   = Column(Integer, ForeignKey("tickets.id"), nullable=False, index=True)
    event_id    = Column(Integer, nullable=False, index=True)
    client_uuid = Column(String(40), nullable=True, unique=True)
    scanned_at  = Column(DateTime, nullable=False, default=datetime.utcnow)   # heure du téléphone si hors ligne
    synced_at   = Column(DateTime, nullable=False, default=datetime.utcnow)
    by_user_id  = Column(Integer, nullable=True)
    device_id   = Column(String(64), nullable=True)
    source      = Column(String(10), nullable=False, default="online")     # online | offline
    conflict    = Column(Boolean, nullable=False, default=False)
    reason      = Column(String(200), nullable=True)
