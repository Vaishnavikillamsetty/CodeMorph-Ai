from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.core.deps import get_current_user
from app.db.session import get_db
from app.models.conversion import ConversionHistory
from app.models.user import User
from app.schemas.conversion import ConversionHistoryItem

router = APIRouter(prefix="/history", tags=["History"])


@router.get("", response_model=List[ConversionHistoryItem])
def my_history(limit: int = Query(50, ge=1, le=100), offset: int = Query(0, ge=0), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return db.query(ConversionHistory).filter(ConversionHistory.user_id == user.id).order_by(ConversionHistory.created_at.desc()).offset(offset).limit(limit).all()


@router.delete("/{item_id}", status_code=204)
def delete_item(item_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    item = db.query(ConversionHistory).filter(ConversionHistory.id == item_id, ConversionHistory.user_id == user.id).first()
    if not item:
        raise HTTPException(404, "This conversion is not in your history.")
    db.delete(item)
    db.commit()
