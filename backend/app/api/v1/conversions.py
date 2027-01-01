import time
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.core.ai import translate
from app.core.config import settings
from app.core.deps import get_current_user
from app.db.session import get_db
from app.models.api_usage import ApiUsage
from app.models.conversion import ConversionHistory
from app.models.user import User, UserRole
from app.schemas.conversion import ConversionRequest, ConversionResponse

router = APIRouter(prefix="/conversions", tags=["Convert"])


@router.post("/convert", response_model=ConversionResponse)
async def convert(body: ConversionRequest, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    today = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    if db.query(ApiUsage).filter(ApiUsage.created_at >= today).count() >= settings.AI_DAILY_LIMIT:
        raise HTTPException(429, "The AI has reached its limit for today. JavaScript and Python still work.")

    # The use is taken first, in one step, so two requests at once cannot share the last one.
    free = user.role == UserRole.USER
    if free:
        taken = db.query(User).filter(User.id == user.id, User.free_credits_used < settings.FREE_TIER_CONVERSION_LIMIT).update({User.free_credits_used: User.free_credits_used + 1}, synchronize_session=False)
        db.commit()
        if not taken:
            raise HTTPException(402, f"You have used your {settings.FREE_TIER_CONVERSION_LIMIT} free AI conversions. JavaScript and Python are still free.")
    user_id, started = user.id, time.perf_counter()
    try:
        code, notes, usage = await translate(body.source_language, body.target_language, body.source_code)
    except BaseException:
        if free:
            db.query(User).filter(User.id == user_id).update({User.free_credits_used: User.free_credits_used - 1}, synchronize_session=False)
            db.commit()
        raise
    took = round((time.perf_counter() - started) * 1000, 1)
    item = ConversionHistory(
        user_id=user_id, source_language=body.source_language, target_language=body.target_language, model_used=settings.OPENAI_MODEL, source_code=body.source_code, target_code=code,
        explanation="\n".join(notes) or None, execution_time_ms=took, code_size_bytes=len(body.source_code.encode()), tokens_used=usage.get("total_tokens", 0),
    )
    db.add_all([item, ApiUsage(user_id=user_id, endpoint="/conversions/convert", model=settings.OPENAI_MODEL, prompt_tokens=usage.get("prompt_tokens", 0), completion_tokens=usage.get("completion_tokens", 0), latency_ms=took)])
    db.commit()
    return ConversionResponse(id=item.id, source_language=item.source_language, target_language=item.target_language, source_code=item.source_code, target_code=code, created_at=item.created_at, notes=notes)
