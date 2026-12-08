"""Offre fondateurs (décision CTO du 08/12/2026) : FONDATEURS_MAX organisateurs au plus, commission
organisateur à 0 % sur UN événement désigné par l'admin (leur premier événement payant).

Le taux est figé dans chaque Payment.organizer_amount à l'initiation du paiement : retirer ou
déplacer l'offre ne change jamais les ventes déjà faites. Table neuve : create_all au boot."""
from datetime import datetime

from sqlalchemy import Column, DateTime, ForeignKey, Integer, String

from core.database import Base


class FounderOffer(Base):
    __tablename__ = "founder_offers"

    id           = Column(Integer, primary_key=True)
    organizer_id = Column(Integer, ForeignKey("users.id"), nullable=False, unique=True, index=True)
    event_id     = Column(Integer, ForeignKey("events.id"), nullable=False, unique=True, index=True)
    granted_by   = Column(Integer, nullable=True)
    granted_at   = Column(DateTime, nullable=False, default=datetime.utcnow)
    note         = Column(String(300), nullable=True)
