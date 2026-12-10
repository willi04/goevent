"""Notifications déjà envoyées (lot J) : une ligne par (type, référence), clé unique. Réservée AVANT
l'envoi : deux passages de réconciliation (ou deux instances) n'envoient jamais deux fois le même
résumé ou le même rappel. L'envoi lui-même est journalisé et relancé par core/mailer. Table neuve."""
from datetime import datetime

from sqlalchemy import Column, DateTime, Integer, String, UniqueConstraint

from core.database import Base


class NotificationSent(Base):
    __tablename__ = "notifications_sent"
    __table_args__ = (UniqueConstraint("kind", "ref", name="uq_notifications_sent_kind_ref"),)

    id         = Column(Integer, primary_key=True)
    kind       = Column(String(20), nullable=False)     # versement, resume, resume_jour, veille
    ref        = Column(String(80), nullable=False)     # id du retrait, organisateur:date, événement…
    user_id    = Column(Integer, nullable=True, index=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow, index=True)
