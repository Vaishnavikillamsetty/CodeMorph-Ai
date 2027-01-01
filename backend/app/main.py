from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.api import api_router
from app.core.config import settings
from app.core.security import get_password_hash
from app.db.base import Base
from app.db.session import SessionLocal, engine
from app.models.user import User, UserRole

Base.metadata.create_all(bind=engine)


def create_first_admin() -> None:
    """Makes the admin account from ADMIN_EMAIL and ADMIN_PASSWORD when there is no admin yet."""
    if not (settings.ADMIN_EMAIL and settings.ADMIN_PASSWORD):
        return
    email = settings.ADMIN_EMAIL.strip().lower()
    with SessionLocal() as db:
        if db.query(User).filter((User.role == UserRole.ADMIN) | (User.email == email)).first():
            return
        db.add(User(full_name="Admin", username=email, email=email, hashed_password=get_password_hash(settings.ADMIN_PASSWORD), role=UserRole.ADMIN))
        db.commit()


create_first_admin()

app = FastAPI(title=settings.PROJECT_NAME, version=settings.VERSION, openapi_url=f"{settings.API_V1_STR}/openapi.json")
app.add_middleware(CORSMiddleware, allow_origins=settings.BACKEND_CORS_ORIGINS, allow_methods=["*"], allow_headers=["Authorization", "Content-Type"])
app.include_router(api_router, prefix=settings.API_V1_STR)


@app.get("/health", tags=["Health"])
def health():
    return {"status": "ok"}
