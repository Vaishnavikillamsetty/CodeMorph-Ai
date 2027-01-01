from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.core.deps import get_admin
from app.db.session import get_db
from app.models.conversion import ConversionHistory
from app.models.user import User
from app.schemas.user import UserAdminUpdate, UserResponse

router = APIRouter(prefix="/admin", tags=["Admin"], dependencies=[Depends(get_admin)])


@router.get("/metrics")
def metrics(db: Session = Depends(get_db)):
    today = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    count = func.count(ConversionHistory.id)
    pairs = db.query(ConversionHistory.source_language, ConversionHistory.target_language, count).group_by(ConversionHistory.source_language, ConversionHistory.target_language).order_by(count.desc()).limit(6).all()
    return {
        "users": {"total": db.query(User).count(), "new_today": db.query(User).filter(User.created_at >= today).count()},
        "conversions": {"total": db.query(ConversionHistory).count(), "today": db.query(ConversionHistory).filter(ConversionHistory.created_at >= today).count()},
        "pairs": [{"source": s, "target": t, "count": n} for s, t, n in pairs],
    }


@router.get("/users")
def people(search: str = Query("", max_length=100), limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0), db: Session = Depends(get_db)):
    found = db.query(User)
    if search.strip():
        found = found.filter(or_(User.email.icontains(search.strip(), autoescape=True), User.full_name.icontains(search.strip(), autoescape=True)))
    users = found.order_by(User.created_at.desc()).offset(offset).limit(limit).all()
    return {"total": found.count(), "users": [UserResponse.model_validate(u) for u in users]}


def _someone_else(user_id: int, admin: User, db: Session) -> User:
    if user_id == admin.id:
        raise HTTPException(400, "You cannot change your own account here.")
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(404, "This person no longer has an account.")
    return user


@router.patch("/users/{user_id}")
def change(user_id: int, body: UserAdminUpdate, db: Session = Depends(get_db), admin: User = Depends(get_admin)):
    user = _someone_else(user_id, admin, db)
    for field, value in body.model_dump(exclude_none=True).items():
        setattr(user, field, value)
    db.commit()
    return {"user": UserResponse.model_validate(user)}


@router.delete("/users/{user_id}", status_code=204)
def remove(user_id: int, db: Session = Depends(get_db), admin: User = Depends(get_admin)):
    db.delete(_someone_else(user_id, admin, db))
    db.commit()
