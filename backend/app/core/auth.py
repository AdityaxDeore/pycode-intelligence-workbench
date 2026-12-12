"""Provider-agnostic OIDC bearer authentication and trusted user resolution.

Design contract (see SECURITY.md):

* Identity comes only from a verified access token issued by the configured
  authority. A client cannot select its own ``user_id``.
* Users are resolved by the stable ``(issuer, subject)`` pair. Email and display
  names are optional profile attributes and are never used to match users.
* Every protected route uses the single ``get_current_user`` dependency, so
  ownership checks cannot drift between endpoints.
* Configuration is environment driven; no identity provider is hardcoded.
* Missing or invalid configuration fails closed (HTTP 503) instead of falling
  back to a development identity.
"""

from __future__ import annotations

import json
import logging
import threading
from dataclasses import dataclass, field
from typing import Any, Mapping, Optional, Tuple

import jwt
from fastapi import Depends, HTTPException, Request, status
from jwt import PyJWKClient
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.database import get_db
from app.models.models import User

logger = logging.getLogger(__name__)

# Asymmetric signature algorithms only. Symmetric algorithms (HS256...) are
# rejected: a JWKS public key must never be usable as an HMAC secret.
_ALLOWED_ALGORITHMS = frozenset(
    {
        "RS256",
        "RS384",
        "RS512",
        "ES256",
        "ES384",
        "ES512",
        "PS256",
        "PS384",
        "PS512",
        "EdDSA",
    }
)

# Claims that must be present and verified on every access token.
_REQUIRED_CLAIMS = ("exp", "iss", "sub", "aud")

AUTH_MODE_OIDC = "oidc"
AUTH_MODE_DEVELOPMENT = "development"


class AuthConfigurationError(RuntimeError):
    """Raised when authentication configuration is missing or unsafe."""


class InvalidCredentialsError(Exception):
    """Raised when a bearer token cannot be trusted."""


@dataclass(frozen=True)
class AuthConfig:
    """Resolved, validated authentication configuration for one request."""

    mode: str = AUTH_MODE_OIDC
    issuer: Optional[str] = None
    audience: Optional[str] = None
    algorithms: Tuple[str, ...] = ("RS256",)
    jwks_url: Optional[str] = None
    jwks: Optional[Mapping[str, Any]] = None
    required_claim: Optional[str] = None
    required_value: Optional[str] = None
    dev_issuer: str = "urn:pycode-workbench:local-dev"
    dev_subject: str = "local-development-user"
    dev_email: Optional[str] = None
    extra: Mapping[str, Any] = field(default_factory=dict)


def load_auth_config() -> AuthConfig:
    """Build the auth configuration from settings, validating it strictly."""

    mode = (settings.AUTH_MODE or "").strip().lower()
    app_env = (settings.APP_ENV or "").strip().lower()

    if mode == AUTH_MODE_DEVELOPMENT:
        if app_env != "development":
            raise AuthConfigurationError(
                "AUTH_MODE=development is permitted only when APP_ENV=development."
            )
        return AuthConfig(
            mode=AUTH_MODE_DEVELOPMENT,
            dev_issuer=settings.AUTH_DEV_ISSUER,
            dev_subject=settings.AUTH_DEV_SUBJECT,
            dev_email=settings.AUTH_DEV_EMAIL,
        )

    if mode != AUTH_MODE_OIDC:
        raise AuthConfigurationError(f"Unsupported AUTH_MODE: {settings.AUTH_MODE!r}.")

    issuer = (settings.OIDC_ISSUER or "").strip()
    audience = (settings.OIDC_AUDIENCE or "").strip()
    if not issuer or not audience:
        raise AuthConfigurationError(
            "OIDC_ISSUER and OIDC_AUDIENCE are required when AUTH_MODE=oidc."
        )

    algorithms = tuple(
        alg.strip() for alg in (settings.OIDC_ALGORITHMS or ["RS256"]) if alg.strip()
    )
    if not algorithms:
        raise AuthConfigurationError("OIDC_ALGORITHMS must list at least one algorithm.")
    rejected = [alg for alg in algorithms if alg not in _ALLOWED_ALGORITHMS]
    if rejected:
        raise AuthConfigurationError(
            f"Rejected OIDC signing algorithm(s): {', '.join(rejected)}. "
            "Only asymmetric algorithms are accepted."
        )

    jwks_url = (settings.OIDC_JWKS_URL or "").strip() or None
    jwks: Optional[Mapping[str, Any]] = None
    raw_jwks = (settings.OIDC_JWKS_JSON or "").strip()
    if raw_jwks:
        try:
            parsed = json.loads(raw_jwks)
        except json.JSONDecodeError as exc:
            raise AuthConfigurationError("OIDC_JWKS_JSON is not valid JSON.") from exc
        if not isinstance(parsed, dict) or not isinstance(parsed.get("keys"), list):
            raise AuthConfigurationError("OIDC_JWKS_JSON must contain a 'keys' array.")
        jwks = parsed
    elif jwks_url is None:
        # Fall back to standard OIDC discovery for the configured issuer.
        jwks_url = f"{issuer.rstrip('/')}/.well-known/openid-configuration"

    required_claim = (settings.OIDC_ACCESS_TOKEN_CLAIM or "").strip() or None
    required_value = (settings.OIDC_ACCESS_TOKEN_VALUE or "").strip() or None
    if required_claim and required_value is None:
        raise AuthConfigurationError(
            "OIDC_ACCESS_TOKEN_VALUE is required when OIDC_ACCESS_TOKEN_CLAIM is set."
        )

    return AuthConfig(
        mode=AUTH_MODE_OIDC,
        issuer=issuer,
        audience=audience,
        algorithms=algorithms,
        jwks_url=jwks_url,
        jwks=jwks,
        required_claim=required_claim,
        required_value=required_value,
    )


# ---------------------------------------------------------------------------
# Signing-key resolution
# ---------------------------------------------------------------------------

_jwks_clients: dict[str, PyJWKClient] = {}
_jwks_lock = threading.Lock()


def _get_jwks_client(url: str) -> PyJWKClient:
    with _jwks_lock:
        client = _jwks_clients.get(url)
        if client is None:
            client = PyJWKClient(url, cache_keys=True)
            _jwks_clients[url] = client
        return client


def reset_jwks_cache() -> None:
    """Drop cached JWKS clients (used by tests and after config changes)."""
    with _jwks_lock:
        _jwks_clients.clear()


def _signing_key_for(token: str, config: AuthConfig) -> Any:
    try:
        header = jwt.get_unverified_header(token)
    except jwt.PyJWTError as exc:
        raise InvalidCredentialsError("Malformed token header.") from exc

    kid = header.get("kid")
    algorithm = header.get("alg")

    if config.jwks is not None:
        keys = config.jwks.get("keys") or []
        candidates = [
            key
            for key in keys
            if (kid is None or key.get("kid") == kid)
            and (key.get("alg") in (None, algorithm))
        ]
        if not candidates:
            raise InvalidCredentialsError("No trusted signing key matches this token.")
        try:
            return jwt.PyJWK(candidates[0]).key
        except jwt.PyJWTError as exc:
            raise InvalidCredentialsError("Trusted signing key is unusable.") from exc

    if not config.jwks_url:
        raise InvalidCredentialsError("No trusted key source is configured.")

    try:
        signing_key = _get_jwks_client(config.jwks_url).get_signing_key_from_jwt(token)
    except jwt.PyJWTError as exc:
        raise InvalidCredentialsError("Signing key could not be resolved.") from exc
    return signing_key.key


def verify_access_token(token: str, config: AuthConfig) -> dict:
    """Verify an access token and return its trusted claims.

    Raises ``InvalidCredentialsError`` for any problem. The claim payload is
    never trusted before signature, issuer, audience and time validation.
    """

    try:
        header = jwt.get_unverified_header(token)
    except jwt.PyJWTError as exc:
        raise InvalidCredentialsError("Malformed token header.") from exc

    algorithm = header.get("alg")
    if not isinstance(algorithm, str) or algorithm not in config.algorithms:
        raise InvalidCredentialsError("Token signing algorithm is not permitted.")

    signing_key = _signing_key_for(token, config)

    try:
        claims = jwt.decode(
            token,
            signing_key,
            algorithms=list(config.algorithms),
            audience=config.audience,
            issuer=config.issuer,
            options={
                "verify_signature": True,
                "verify_exp": True,
                "verify_nbf": True,
                "verify_iat": False,
                "verify_aud": True,
                "verify_iss": True,
                "require": list(_REQUIRED_CLAIMS),
            },
        )
    except jwt.PyJWTError as exc:
        raise InvalidCredentialsError("Token validation failed.") from exc

    # An ID token carries the client id as audience and is therefore already
    # rejected by the audience check. Providers that mark access tokens with a
    # dedicated claim can enforce it here as well.
    if config.required_claim is not None:
        if claims.get(config.required_claim) != config.required_value:
            raise InvalidCredentialsError("Token is not an API access token.")

    subject = claims.get("sub")
    issuer = claims.get("iss")
    if not isinstance(subject, str) or not subject.strip():
        raise InvalidCredentialsError("Token subject is missing.")
    if not isinstance(issuer, str) or not issuer.strip():
        raise InvalidCredentialsError("Token issuer is missing.")
    if issuer != config.issuer:
        raise InvalidCredentialsError("Token issuer is not trusted.")

    return claims


# ---------------------------------------------------------------------------
# User resolution
# ---------------------------------------------------------------------------


def _available_email(db: Session, email: Optional[str]) -> Optional[str]:
    """Return the email when it is a free profile slot, else ``None``.

    Email is a profile attribute, never identity: when two distinct subjects
    present the same address, the second one simply keeps no email instead of
    failing identity resolution.
    """

    if not email:
        return None
    taken = db.query(User.id).filter(User.email == email).first()
    return None if taken is not None else email


def get_or_create_user(
    db: Session,
    issuer: str,
    subject: str,
    email: Optional[str] = None,
) -> User:
    """Resolve the user for a verified ``(issuer, subject)`` identity.

    Email is stored as a profile attribute when present, but it is never used
    to match an existing account: emails change and are not identity.
    """

    user = (
        db.query(User)
        .filter(User.issuer == issuer, User.subject == subject)
        .first()
    )
    if user is not None:
        return user

    user = User(issuer=issuer, subject=subject, email=_available_email(db, email))
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        # Concurrent first login for the same identity: keep the existing row.
        db.rollback()
        user = (
            db.query(User)
            .filter(User.issuer == issuer, User.subject == subject)
            .first()
        )
        if user is None:
            raise
        return user
    db.refresh(user)
    return user


def _bearer_token(request: Request) -> str:
    header = request.headers.get("Authorization")
    if not header:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    scheme, _, credentials = header.partition(" ")
    if scheme.lower() != "bearer" or not credentials.strip():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return credentials.strip()


def get_auth_config() -> AuthConfig:
    """FastAPI dependency: validated auth config, failing closed."""

    try:
        return load_auth_config()
    except AuthConfigurationError as exc:
        logger.error("Authentication misconfigured; rejecting request: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication is not configured for this deployment.",
        ) from exc


def get_current_user(
    request: Request,
    db: Session = Depends(get_db),
    config: AuthConfig = Depends(get_auth_config),
) -> User:
    """Trusted authenticated user for the current request.

    This is the only place an authenticated identity is established. Ownership
    must always be derived from the returned ``User.id``.
    """

    if config.mode == AUTH_MODE_DEVELOPMENT:
        # Local development identity: values come from configuration only.
        return get_or_create_user(
            db,
            issuer=config.dev_issuer,
            subject=config.dev_subject,
            email=config.dev_email,
        )

    token = _bearer_token(request)
    try:
        claims = verify_access_token(token, config)
    except InvalidCredentialsError as exc:
        logger.info("Rejected bearer token: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token.",
            headers={"WWW-Authenticate": "Bearer error=\"invalid_token\""},
        ) from exc

    email = claims.get("email")
    return get_or_create_user(
        db,
        issuer=claims["iss"],
        subject=claims["sub"],
        email=email if isinstance(email, str) else None,
    )
