"""
api/sessions.py — Sessions ouvertes (appareils connectés).

Compte connecté : liste de ses sessions, « me déconnecter de partout ailleurs ».
Admin : sessions d'un compte (membre de l'équipe, agent…), fermeture d'une session ou de toutes.
Toute fermeture est journalisée (security_logs).
"""
from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from core import auth_sessions as sessions
from core.database import get_db
from core.limiter import limiter, user_key
from core.permissions import get_current_admin
from core.security import get_current_user, log_security_event
from models.auth_session import AuthSession
from models.user import User

router = APIRouter(tags=["sessions"])


@router.get("/auth/sessions")
@limiter.limit("30/minute", key_func=user_key)
def my_sessions(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    sid = getattr(request.state, "sid", None)
    return [sessions.session_out(s, sid) for s in sessions.active_sessions(db, user.id)]


@router.post("/auth/sessions/revoke-others")
@limiter.limit("10/minute", key_func=user_key)
def revoke_my_other_sessions(request: Request, db: Session = Depends(get_db),
                             user: User = Depends(get_current_user)):
    n = sessions.revoke_all(db, user.id, "user_revoke_others", except_sid=getattr(request.state, "sid", None))
    log_security_event(db, "sessions_revoked", request, user.id, "Déconnexion des autres appareils : %d session(s)" % n)
    return {"revoked": n}


@router.delete("/auth/sessions/{session_id}")
@limiter.limit("30/minute", key_func=user_key)
def revoke_my_session(request: Request, session_id: str, db: Session = Depends(get_db),
                      user: User = Depends(get_current_user)):
    """« Déconnecter cet appareil » (écran Sécurité du compte). Seulement une session du compte
    connecté ; la session courante peut être fermée aussi (le front se déconnecte alors)."""
    s = db.query(AuthSession).filter(AuthSession.id == session_id, AuthSession.user_id == user.id).first()
    if not s:
        raise HTTPException(404, "Session introuvable")
    current = s.id == getattr(request.state, "sid", None)
    if sessions.revoke_session(db, s, "user_revoke"):
        log_security_event(db, "session_revoked", request, user.id,
                           "Appareil déconnecté : session %s…%s" % (s.id[:6], " (courante)" if current else ""))
    return {"revoked": 1, "current": current}


def _target(db: Session, user_id: int) -> User:
    u = db.query(User).filter(User.id == user_id).first()
    if not u:
        raise HTTPException(404, "Compte introuvable")
    return u


@router.get("/admin/users/{user_id}/sessions")
@limiter.limit("60/minute", key_func=user_key)
def admin_user_sessions(request: Request, user_id: int, db: Session = Depends(get_db),
                        admin: User = Depends(get_current_admin)):
    _target(db, user_id)
    sid = getattr(request.state, "sid", None)
    return [sessions.session_out(s, sid) for s in sessions.active_sessions(db, user_id)]


@router.delete("/admin/users/{user_id}/sessions/{session_id}")
@limiter.limit("30/minute", key_func=user_key)
def admin_revoke_session(request: Request, user_id: int, session_id: str, db: Session = Depends(get_db),
                         admin: User = Depends(get_current_admin)):
    s = db.query(AuthSession).filter(AuthSession.id == session_id, AuthSession.user_id == user_id).first()
    if not s:
        raise HTTPException(404, "Session introuvable")
    if sessions.revoke_session(db, s, "admin_revoke"):
        log_security_event(db, "session_revoked_by_admin", request, admin.id,
                           "Session %s… du compte #%d fermée" % (s.id[:6], user_id))
    return {"revoked": 1}


@router.post("/admin/users/{user_id}/sessions/revoke-all")
@limiter.limit("30/minute", key_func=user_key)
def admin_revoke_all(request: Request, user_id: int, db: Session = Depends(get_db),
                     admin: User = Depends(get_current_admin)):
    _target(db, user_id)
    keep = getattr(request.state, "sid", None) if user_id == admin.id else None
    n = sessions.revoke_all(db, user_id, "admin_revoke_all", except_sid=keep)
    log_security_event(db, "sessions_revoked_by_admin", request, admin.id,
                       "Compte #%d : %d session(s) fermée(s)" % (user_id, n))
    return {"revoked": n}
