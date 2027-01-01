from fastapi import APIRouter

from app.api.v1 import admin, auth, conversions, history, users

api_router = APIRouter()
for part in (auth, users, conversions, history, admin):
    api_router.include_router(part.router)
