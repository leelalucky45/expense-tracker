from functools import lru_cache
from typing import Annotated
from uuid import UUID

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.config import get_settings

# Asymmetric algorithms only. Accepting HS256 here would allow key-confusion attacks.
ALGORITHMS = ["ES256", "RS256"]
AUDIENCE = "authenticated"

bearer = HTTPBearer(auto_error=False, description="Supabase access token")


@lru_cache
def get_jwks_client() -> jwt.PyJWKClient:
    return jwt.PyJWKClient(get_settings().jwks_url, cache_jwk_set=True, lifespan=600, timeout=5)


def unauthorized() -> HTTPException:
    return HTTPException(
        status.HTTP_401_UNAUTHORIZED,
        "Invalid or expired token",
        headers={"WWW-Authenticate": "Bearer"},
    )


def get_user_id(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> UUID:
    """Verify the access token and return its user ID, the only source of identity."""
    if credentials is None:
        raise unauthorized()
    token = credentials.credentials
    try:
        # Reject unsupported tokens before they can trigger a JWKS request.
        if jwt.get_unverified_header(token).get("alg") not in ALGORITHMS:
            raise unauthorized()
        key = get_jwks_client().get_signing_key_from_jwt(token)
        claims = jwt.decode(
            token,
            key.key,
            algorithms=ALGORITHMS,
            audience=AUDIENCE,
            issuer=get_settings().issuer,
            leeway=10,
            options={"require": ["exp", "iss", "aud", "sub"]},
        )
        return UUID(claims["sub"])
    except jwt.PyJWKClientConnectionError as error:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "Login service is unavailable"
        ) from error
    except (jwt.PyJWTError, ValueError) as error:
        raise unauthorized() from error


UserId = Annotated[UUID, Depends(get_user_id)]
