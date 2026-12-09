"""Avance sur recettes (lot L, décision CTO du 08/12/2026) : ouverte organisateur par organisateur
par l'admin, après vérification de l'organisateur et signature de l'engagement de remboursement.
Taux et plafond propres à chaque organisateur (progression 30 % → 40-50 % après des événements
sans incident). Une ligne par organisateur ; la retirer ferme l'avance (journal de sécurité
pour l'historique). Table neuve : create_all au boot."""
from datetime import datetime

from sqlalchemy import Column, DateTime, ForeignKey, Integer, String

from core.database import Base


class AdvanceAgreement(Base):
    __tablename__ = "advance_agreements"

    id           = Column(Integer, primary_key=True)
    organizer_id = Column(Integer, ForeignKey("users.id"), nullable=False, unique=True, index=True)
    rate_pct     = Column(Integer, nullable=False)        # % de la part organisateur encaissée en ligne
    cap_fcfa     = Column(Integer, nullable=False)        # plafond par événement
    note         = Column(String(300), nullable=False)    # référence de l'engagement signé, vérification
    granted_by   = Column(Integer, nullable=True)
    granted_at   = Column(DateTime, nullable=False, default=datetime.utcnow)
