"""
core/mailer.py
Point d'envoi unique des e-mails (lot E). Avant : 8 copies de la connexion SMTP Gmail dans
core/email.py, sans journal ; un échec (quota Gmail, réseau) se perdait dans les logs : un
acheteur pouvait ne jamais recevoir son billet sans que personne le sache.

- Transport réglable sur Render (SMTP_HOST / PORT / SECURITY / USER / PASSWORD, MAIL_FROM,
  MAIL_REPLY_TO) : Gmail par défaut, service dédié (ZeptoMail) sans changer le code.
- Journal email_outbox : chaque envoi (type, destinataire, sujet, statut).
- Échec : message gardé et relancé par la réconciliation (relancer_envois), avec attente
  croissante, abandon après MAX_TENTATIVES ou MAX_AGE. Les codes de sécurité ne sont jamais
  relancés (valables 15 min, un code tardif ne sert à rien et inquiète).
- Le journal ne bloque jamais un envoi : une base indisponible n'empêche pas le billet de partir.
"""
import smtplib
from datetime import datetime, timedelta
from email.message import Message
from email.mime.multipart import MIMEMultipart
from email.utils import formataddr, formatdate, make_msgid, parseaddr

from core.config import settings

MAX_TENTATIVES = 5
MAX_AGE = timedelta(hours=24)
ATTENTES = [timedelta(minutes=5), timedelta(minutes=15), timedelta(hours=1), timedelta(hours=3)]
SANS_RELANCE = {"code", "verification"}   # codes : périmés en 15-30 min, jamais relancés
LOT_RELANCE = 10                 # envois relancés par passage de réconciliation


def _adresse_from() -> str:
    return (settings.MAIL_FROM or settings.SENDER_EMAIL or "").strip()


def _identifiants() -> tuple[str, str]:
    return ((settings.SMTP_USER or settings.SENDER_EMAIL or "").strip(),
            settings.SMTP_PASSWORD or settings.SENDER_PASSWORD or "")


def actif() -> bool:
    user, pwd = _identifiants()
    return bool(user and pwd and _adresse_from())


def nouveau_message(to: str, subject: str, subtype: str = "mixed") -> MIMEMultipart:
    """En-têtes communs : From (nom + adresse d'expédition), To, Subject, Reply-To, Date, Message-ID
    au domaine d'expédition (meilleure délivrabilité qu'un Message-ID attribué par le relais)."""
    to = str(to or "").strip()
    if not to or "\n" in to or "\r" in to:
        raise ValueError("Destinataire invalide")
    msg = MIMEMultipart(subtype)
    adresse = _adresse_from()
    msg["From"] = formataddr((settings.MAIL_FROM_NAME or "GoEvent", adresse))
    msg["To"] = to
    # Titres saisis par des tiers (organisateurs) : jamais de retour à la ligne dans un en-tête
    msg["Subject"] = " ".join(str(subject or "").split())[:200]
    if settings.MAIL_REPLY_TO:
        msg["Reply-To"] = settings.MAIL_REPLY_TO
    msg["Date"] = formatdate(localtime=False)
    domaine = adresse.rsplit("@", 1)[-1] if "@" in adresse else None
    msg["Message-ID"] = make_msgid(domain=domaine)
    return msg


def _transmettre(msg: Message) -> None:
    """Une connexion SMTP par envoi (volumes faibles ; aucune connexion gardée entre deux requêtes)."""
    user, pwd = _identifiants()
    if (settings.SMTP_SECURITY or "").lower() == "ssl":
        server = smtplib.SMTP_SSL(settings.SMTP_HOST, settings.SMTP_PORT, timeout=15)
    else:
        server = smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=15)
        server.starttls()
    try:
        server.login(user, pwd)
        server.send_message(msg)
    finally:
        try:
            server.quit()
        except Exception:
            pass


def _erreur(e: Exception) -> str:
    # Jamais le mot de passe : smtplib ne l'inclut pas dans ses exceptions ; on tronque quand même.
    return ("%s: %s" % (type(e).__name__, e))[:300]


def _destinataire(msg: Message) -> str:
    return (parseaddr(str(msg.get("To") or ""))[1] or str(msg.get("To") or ""))[:254]


def _journaliser(kind: str, msg: Message, ok: bool, err: str | None) -> None:
    try:
        from core.database import SessionLocal
        from models.email_outbox import EmailOutbox
        db = SessionLocal()
        try:
            now = datetime.utcnow()
            relance = not ok and kind not in SANS_RELANCE
            db.add(EmailOutbox(
                kind=kind[:40], recipient=_destinataire(msg), subject=str(msg.get("Subject") or "")[:200],
                status="sent" if ok else ("failed" if relance else "abandoned"), attempts=1,
                last_error=err, raw=msg.as_bytes() if relance else None,
                next_try_at=now + ATTENTES[0] if relance else None,
                created_at=now, sent_at=now if ok else None))
            db.commit()
        finally:
            db.close()
    except Exception as e:     # le journal ne bloque jamais l'envoi
        print(f"⚠️ Journal e-mail indisponible : {type(e).__name__}")


def envoyer(msg: Message, kind: str) -> bool:
    """Envoie, journalise ; en cas d'échec, le message est gardé pour être relancé."""
    if not actif():
        print(f"⚠️ E-mail non configuré : {kind} non envoyé")
        return False
    try:
        _transmettre(msg)
    except Exception as e:
        err = _erreur(e)
        print(f"❌ E-mail {kind} non envoyé : {err}")
        _journaliser(kind, msg, False, err)
        return False
    _journaliser(kind, msg, True, None)
    return True


def relancer_envois(limite: int = LOT_RELANCE) -> dict:
    """Relance les envois en échec arrivés à échéance (appelé par la réconciliation, sous son bail).
    Deux échecs de suite = le service est en panne : on s'arrête, le prochain passage reprendra."""
    from core.database import SessionLocal
    from models.email_outbox import EmailOutbox
    from email import message_from_bytes, policy
    res = {"sent": 0, "failed": 0, "abandoned": 0}
    if not actif():
        return res
    db = SessionLocal()
    try:
        now = datetime.utcnow()
        # Trop vieux ou trop tentés : abandon (message effacé)
        for o in db.query(EmailOutbox).filter(EmailOutbox.status == "failed",
                                              EmailOutbox.created_at < now - MAX_AGE).all():
            o.status, o.raw, o.next_try_at = "abandoned", None, None
            res["abandoned"] += 1
        db.commit()
        lot = (db.query(EmailOutbox).filter(EmailOutbox.status == "failed", EmailOutbox.next_try_at <= now)
               .order_by(EmailOutbox.next_try_at).limit(limite).with_for_update(skip_locked=True).all())
        echecs_suite = 0
        for o in lot:
            if echecs_suite >= 2:
                break
            try:
                _transmettre(message_from_bytes(o.raw or b"", policy=policy.SMTP))
            except Exception as e:
                echecs_suite += 1
                o.attempts += 1
                o.last_error = _erreur(e)
                if o.attempts >= MAX_TENTATIVES:
                    o.status, o.raw, o.next_try_at = "abandoned", None, None
                    res["abandoned"] += 1
                else:
                    o.next_try_at = datetime.utcnow() + ATTENTES[min(o.attempts - 1, len(ATTENTES) - 1)]
                    res["failed"] += 1
            else:
                echecs_suite = 0
                o.attempts += 1
                o.status, o.raw, o.next_try_at, o.sent_at, o.last_error = "sent", None, None, datetime.utcnow(), None
                res["sent"] += 1
            db.commit()
        return res
    finally:
        db.close()


def purger_journal(db) -> int:
    """Données personnelles : lignes du journal effacées après EMAIL_JOURNAL_JOURS jours."""
    from models.email_outbox import EmailOutbox
    limite = datetime.utcnow() - timedelta(days=max(7, settings.EMAIL_JOURNAL_JOURS))
    n = db.query(EmailOutbox).filter(EmailOutbox.created_at < limite).delete(synchronize_session=False)
    db.commit()
    return n
