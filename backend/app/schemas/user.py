from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field, computed_field

from app.core.config import settings
from app.models.user import UserRole


class UserResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    full_name: str
    email: str
    role: UserRole
    is_active: bool
    free_credits_used: int
    created_at: Optional[datetime] = None

    @computed_field
    @property
    def remaining_free_credits(self) -> Optional[int]:
        """None means unlimited."""
        return max(0, settings.FREE_TIER_CONVERSION_LIMIT - self.free_credits_used) if self.role == UserRole.USER else None


class PasswordChange(BaseModel):
    current_password: str = Field(max_length=200)
    new_password: str


class UserAdminUpdate(BaseModel):
    role: Optional[UserRole] = None
    is_active: Optional[bool] = None
    free_credits_used: Optional[int] = Field(default=None, ge=0)
