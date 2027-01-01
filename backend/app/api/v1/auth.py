from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.limits import failed_logins
from app.core.security import create_access_token, get_password_hash, verify_password
from app.db.session import get_db
from app.models.user import User, UserRole
from app.schemas.auth import TokenResponse, UserLogin, UserSignUp

router = APIRouter(prefix="/auth", tags=["Sign in"])

# Compared when the account does not exist, so the answer takes equally long.
NOBODY = get_password_hash("nobody has this password")


def _answer(user: User) -> dict:
    return {"access_token": create_access_token(user.id), "expires_in": settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60, "user": user}


@router.post("/signup", response_model=TokenResponse, status_code=201)
def signup(body: UserSignUp, db: Session = Depends(get_db)):
    email = body.email.strip().lower()
    user = User(full_name=body.full_name, username=email, email=email, hashed_password=get_password_hash(body.password), role=UserRole.USER)
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(400, "An account with this email already exists. Sign in instead.") from None
    return _answer(user)


@router.post("/login", response_model=TokenResponse)
def login(body: UserLogin, request: Request, db: Session = Depends(get_db)):
    """Accounts made before version 2 can still sign in with their name."""
    name = body.identifier.strip().lower()
    key = f"{name}|{request.client.host if request.client else ''}"
    failed_logins.check(key)
    user = db.query(User).filter(User.email == name).first() or db.query(User).filter(func.lower(User.username) == name).first()
    if not verify_password(body.password, user.hashed_password if user else NOBODY) or not user:
        failed_logins.add(key)
        raise HTTPException(401, "The email and password do not match.")
    failed_logins.clear(key)
    if not user.is_active:
        raise HTTPException(403, "This account is turned off.")
    return _answer(user)
