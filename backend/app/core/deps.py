from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.core.security import decode_token
from app.db.session import get_db
from app.models.user import User, UserRole

bearer = HTTPBearer(auto_error=False)


def get_current_user(credentials: HTTPAuthorizationCredentials | None = Depends(bearer), db: Session = Depends(get_db)) -> User:
    payload = decode_token(credentials.credentials) if credentials else {}
    user = db.get(User, int(payload["sub"])) if payload.get("type") == "access" and str(payload.get("sub", "")).isdigit() else None
    if not user:
        raise HTTPException(401, "Sign in first.")
    if not user.is_active:
        raise HTTPException(403, "This account is turned off.")
    return user


def get_admin(user: User = Depends(get_current_user)) -> User:
    if user.role != UserRole.ADMIN:
        raise HTTPException(403, "Only an admin can open this.")
    return user
