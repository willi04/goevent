"""Journal des e-mails envoyés par le serveur (lot E) et file des envois à relancer.

Une ligne par e-mail : type, destinataire, sujet, statut. Le message complet (raw) n'est gardé
QUE tant qu'un envoi en échec reste à relancer, puis effacé (envoyé ou abandonné). Lignes
purgées après EMAIL_JOURNAL_JOURS jours (core/mailer.purger_journal). Table neuve : create_all."""
from datetime import datetime

from sqlalchemy import Column, DateTime, Integer, LargeBinary, String

from core.database import Base


class EmailOutbox(Base):
    __tablename__ = "email_outbox"

    id          = Column(Integer, primary_key=True)
    kind        = Column(String(40), nullable=False, index=True)    # billet, code, annulation, …
    recipient   = Column(String(254), nullable=False, index=True)
    subject     = Column(String(200), nullable=True)
    status      = Column(String(12), nullable=False, index=True)    # sent | failed | abandoned
    attempts    = Column(Integer, nullable=False, default=1)
    last_error  = Column(String(300), nullable=True)
    raw         = Column(LargeBinary, nullable=True)                # seulement si à relancer
    next_try_at = Column(DateTime, nullable=True, index=True)
    created_at  = Column(DateTime, nullable=False, default=datetime.utcnow, index=True)
    sent_at     = Column(DateTime, nullable=True)
