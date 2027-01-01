from pydantic import BaseModel, EmailStr, Field, field_validator

from app.schemas.user import UserResponse


def strong(password: str) -> str:
    # bcrypt reads only the first 72 bytes.
    if len(password) < 8 or len(password.encode()) > 72:
        raise ValueError("Use a password of 8 to 72 characters.")
    return password


class UserSignUp(BaseModel):
    full_name: str
    email: EmailStr = Field(max_length=100)
    password: str

    @field_validator("full_name")
    @classmethod
    def check_name(cls, name: str) -> str:
        name = name.strip()
        if not 2 <= len(name) <= 100:
            raise ValueError("Use a name of 2 to 100 characters.")
        return name

    _password = field_validator("password")(strong)


class UserLogin(BaseModel):
    identifier: str = Field(max_length=255)
    password: str = Field(max_length=200)


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserResponse
