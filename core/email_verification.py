"""
core/email_verification.py
Vérification des adresses e-mail (lot V, décision CTO du 10/12/2026).

Avant : une adresse saisie (inscription, profil) devenait aussitôt celle du « PIN oublié » et
des alertes, sans preuve. Une faute de frappe donnait l'accès au compte au titulaire de l'adresse
tapée ; une session volée pouvait poser sa propre adresse, puis réinitialiser le PIN à volonté ;
n'importe qui pouvait « bloquer » une adresse en s'inscrivant avec.

Désormais :
- users.email = adresse CONFIRMÉE (ou antérieure au lot V : conservée telle quelle, décision CTO) ;
  seule utilisée par le « PIN oublié » et les alertes ; index unique.
- users.pending_email = adresse en attente du code ; ne réserve rien. Les billets y partent quand
  même (adresse_billets) : un achat n'est jamais bloqué.
- Changement d'adresse : PIN exigé, ancienne adresse prévenue, ancienne adresse active jusqu'au code.
"""
import hashlib
import hmac
import secrets
from datetime import datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from core.config import settings
from models.email_verification import EmailVerification
from models.user import User

DUREE = timedelta(minutes=30)
ESSAIS_MAX = 5


def normaliser(adresse) -> str:
    return str(adresse or "").strip().lower()


def adresse_billets(user) -> str | None:
    """Billets : l'adresse confirmée, sinon celle en attente (l'achat n'attend pas le code)."""
    return (user.email or user.pending_email or None) if user else None


def _hash(user_id: int, adresse: str, code: str) -> str:
    return hmac.new(settings.SECRET_KEY.encode(), f"{user_id}:{adresse}:{code}".encode(),
                    hashlib.sha256).hexdigest()


def confirmee_ailleurs(db: Session, adresse: str, user_id: int | None) -> bool:
    q = db.query(User.id).filter(func.lower(User.email) == normaliser(adresse))
    if user_id is not None:
        q = q.filter(User.id != user_id)
    return q.first() is not None


def nouveau_code(db: Session, user: User) -> str:
    """Code à 6 chiffres pour user.pending_email ; remplace tout code précédent. À envoyer APRÈS commit."""
    db.query(EmailVerification).filter(EmailVerification.user_id == user.id).delete()
    code = "%06d" % secrets.randbelow(1_000_000)
    db.add(EmailVerification(user_id=user.id, email=normaliser(user.pending_email),
                             code_hash=_hash(user.id, normaliser(user.pending_email), code),
                             expires_at=datetime.utcnow() + DUREE))
    return code


def demander(db: Session, user: User, adresse: str) -> str | None:
    """Pose une adresse à confirmer. Renvoie le code à envoyer, ou None si rien à faire
    (adresse déjà confirmée sur ce compte, ou déjà en attente : renvoyer le code via /resend)."""
    adresse = normaliser(adresse)
    if not adresse:
        raise HTTPException(400, "Adresse e-mail manquante.")
    if user.email and normaliser(user.email) == adresse:
        if user.pending_email:          # retour à l'adresse actuelle : la demande en cours est annulée
            user.pending_email = None
            db.query(EmailVerification).filter(EmailVerification.user_id == user.id).delete()
        return None
    if confirmee_ailleurs(db, adresse, user.id):
        raise HTTPException(409, "Cette adresse est déjà confirmée sur un autre compte.")
    user.pending_email = adresse
    return nouveau_code(db, user)


def verifier(db: Session, user: User, code: str) -> str | None:
    """Confirme pending_email avec le code. Renvoie l'ANCIENNE adresse confirmée (à prévenir), ou None."""
    code = str(code or "").strip()
    v = (db.query(EmailVerification).filter(EmailVerification.user_id == user.id)
         .with_for_update().first())
    if not user.pending_email or v is None or v.email != normaliser(user.pending_email):
        raise HTTPException(400, "Aucune adresse à confirmer : demandez un nouveau code.")
    if v.expires_at < datetime.utcnow():
        raise HTTPException(400, "Code expiré : demandez-en un nouveau.")
    if v.attempts >= ESSAIS_MAX:
        raise HTTPException(429, "Trop d'essais : demandez un nouveau code.")
    if not hmac.compare_digest(v.code_hash, _hash(user.id, v.email, code)):
        v.attempts += 1
        db.commit()
        reste = ESSAIS_MAX - v.attempts
        raise HTTPException(400, "Code incorrect." + (" %d essai(s) restant(s)." % reste if reste > 0 else ""))
    if confirmee_ailleurs(db, v.email, user.id):
        raise HTTPException(409, "Cette adresse vient d'être confirmée sur un autre compte.")
    ancienne = user.email
    user.email = v.email
    user.pending_email = None
    user.email_verified_at = datetime.utcnow()
    db.delete(v)
    return ancienne if ancienne and normaliser(ancienne) != v.email else None


def poser_si_absente(db: Session, user: User, adresse) -> str | None:
    """Adresse saisie au paiement par un compte qui n'en a aucune : posée EN ATTENTE (jamais
    confirmée d'office), code à envoyer après commit. Avant (corrigé au lot K) : le paiement
    écrivait directement users.email, contournant la vérification du lot V. Adresse confirmée sur
    un autre compte : ignorée."""
    adresse = normaliser(adresse)
    if not adresse or user.email or user.pending_email or confirmee_ailleurs(db, adresse, user.id):
        return None
    user.pending_email = adresse
    return nouveau_code(db, user)


def etat(user: User) -> dict:
    """Champs de profil : adresse confirmée, adresse en attente."""
    return {"email": user.email, "email_pending": user.pending_email,
            "email_confirmed": bool(user.email)}
