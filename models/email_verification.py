"""Codes de vérification d'adresse e-mail (lot V). Un seul code actif par compte, haché (HMAC),
30 min, 5 essais. Table neuve : create_all."""
from datetime import datetime

from sqlalchemy import Column, DateTime, ForeignKey, Integer, String

from core.database import Base


class EmailVerification(Base):
    __tablename__ = "email_verifications"

    id         = Column(Integer, primary_key=True)
    user_id    = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    email      = Column(String(254), nullable=False)
    code_hash  = Column(String(64), nullable=False)
    attempts   = Column(Integer, nullable=False, default=0)
    expires_at = Column(DateTime, nullable=False)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
