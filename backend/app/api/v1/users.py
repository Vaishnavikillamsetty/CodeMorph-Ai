from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.core.deps import get_current_user
from app.core.limits import failed_logins
from app.core.security import get_password_hash, verify_password
from app.db.session import get_db
from app.models.user import User
from app.schemas.auth import strong
from app.schemas.user import PasswordChange, UserResponse

router = APIRouter(prefix="/users", tags=["My account"])


@router.get("/me", response_model=UserResponse)
def me(user: User = Depends(get_current_user)):
    return user


@router.put("/password", status_code=204)
def change_password(body: PasswordChange, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    key = f"change|{user.id}"
    failed_logins.check(key)
    if not verify_password(body.current_password, user.hashed_password):
        failed_logins.add(key)
        raise HTTPException(400, "Your current password is not right.")
    try:
        user.hashed_password = get_password_hash(strong(body.new_password))
    except ValueError as problem:
        raise HTTPException(422, str(problem)) from None
    db.commit()
