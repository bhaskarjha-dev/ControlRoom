from __future__ import annotations

import base64
import hashlib
import secrets
import time
from dataclasses import dataclass

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import HTTPException, status


@dataclass(frozen=True)
class PrincipalProfile:
    sub: str
    name: str
    email: str
    tenant_id: str
    groups: list[str]
    scope: str


PRINCIPALS: dict[str, PrincipalProfile] = {
    "user_a": PrincipalProfile(
        sub="user_a",
        name="Ananya Rao (Bank Compliance Approver)",
        email="ananya.rao@tenant-a.example",
        tenant_id="tenant_a",
        groups=["bank_compliance", "approvers"],
        scope="openid profile email dutybound:approve citeright:read",
    ),
    "user_b": PrincipalProfile(
        sub="user_b",
        name="Rohan Mehta (Broker Read-Only Analyst)",
        email="rohan.mehta@tenant-b.example",
        tenant_id="tenant_b",
        groups=["broker_desk"],
        scope="openid profile email citeright:read",
    ),
}


def _b64url_uint(val: int) -> str:
    raw = val.to_bytes((val.bit_length() + 7) // 8, "big")
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


class LocalOidcAuthority:
    def __init__(self, issuer: str = "http://127.0.0.1:8010/oidc") -> None:
        self.issuer = issuer.rstrip("/")
        self.kid = "controlroom-local-rs256-1"
        self._private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        self._public_key = self._private_key.public_key()
        self._private_pem = self._private_key.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.PKCS8,
            encryption_algorithm=serialization.NoEncryption(),
        )
        self._public_pem = self._public_key.public_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PublicFormat.SubjectPublicKeyInfo,
        )
        self._auth_codes: dict[str, dict[str, str]] = {}

    def discovery(self) -> dict[str, object]:
        return {
            "issuer": self.issuer,
            "authorization_endpoint": f"{self.issuer}/authorize",
            "token_endpoint": f"{self.issuer}/token",
            "jwks_uri": f"{self.issuer}/jwks.json",
            "userinfo_endpoint": f"{self.issuer}/userinfo",
            "response_types_supported": ["code"],
            "subject_types_supported": ["public"],
            "id_token_signing_alg_values_supported": ["RS256"],
            "code_challenge_methods_supported": ["S256"],
            "scopes_supported": [
                "openid",
                "profile",
                "email",
                "dutybound:approve",
                "citeright:read",
            ],
        }

    def jwks(self) -> dict[str, object]:
        nums = self._public_key.public_numbers()
        return {
            "keys": [
                {
                    "kty": "RSA",
                    "use": "sig",
                    "alg": "RS256",
                    "kid": self.kid,
                    "n": _b64url_uint(nums.n),
                    "e": _b64url_uint(nums.e),
                }
            ]
        }

    def create_auth_code(
        self,
        user_id: str,
        redirect_uri: str,
        code_challenge: str,
        audience: str = "mcp://citeright",
    ) -> str:
        if user_id not in PRINCIPALS:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unknown user")
        code = f"code_{secrets.token_urlsafe(24)}"
        self._auth_codes[code] = {
            "user_id": user_id,
            "redirect_uri": redirect_uri,
            "code_challenge": code_challenge,
            "audience": audience,
        }
        return code

    def exchange_code(self, code: str, redirect_uri: str, code_verifier: str) -> dict[str, object]:
        record = self._auth_codes.pop(code, None)
        if not record:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid authorization code"
            )
        if record["redirect_uri"] != redirect_uri:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="Mismatched redirect_uri"
            )
        digest = hashlib.sha256(code_verifier.encode("ascii")).digest()
        computed = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
        if computed != record["code_challenge"]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="PKCE code_verifier mismatch"
            )
        return self.issue_tokens(record["user_id"], audience=record["audience"])

    def issue_tokens(
        self, user_id: str, audience: str = "mcp://citeright", ttl_seconds: int = 3600
    ) -> dict[str, object]:
        profile = PRINCIPALS.get(user_id)
        if not profile:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Unknown principal")
        now = int(time.time())
        access_claims = {
            "iss": self.issuer,
            "sub": profile.sub,
            "aud": [audience, "dutybound"],
            "iat": now,
            "exp": now + ttl_seconds,
            "tenant_id": profile.tenant_id,
            "groups": profile.groups,
            "scope": profile.scope,
            "name": profile.name,
            "email": profile.email,
        }
        citeright_claims = {
            "iss": self.issuer,
            "sub": profile.sub,
            "aud": "mcp://citeright",
            "iat": now,
            "exp": now + ttl_seconds,
            "tenant_id": profile.tenant_id,
            "groups": profile.groups,
            "scope": "citeright:read",
        }
        id_claims = {
            "iss": self.issuer,
            "sub": profile.sub,
            "aud": "controlroom-desk",
            "iat": now,
            "exp": now + ttl_seconds,
            "name": profile.name,
            "email": profile.email,
            "tenant_id": profile.tenant_id,
            "groups": profile.groups,
            "scope": profile.scope,
        }
        headers = {"kid": self.kid, "typ": "JWT"}
        access_token = jwt.encode(access_claims, self._private_pem, algorithm="RS256", headers=headers)
        citeright_token = jwt.encode(
            citeright_claims, self._private_pem, algorithm="RS256", headers=headers
        )
        id_token = jwt.encode(id_claims, self._private_pem, algorithm="RS256", headers=headers)
        return {
            "token_type": "Bearer",
            "expires_in": ttl_seconds,
            "access_token": access_token,
            "citeright_token": citeright_token,
            "id_token": id_token,
            "scope": profile.scope,
            "principal": {
                "sub": profile.sub,
                "name": profile.name,
                "email": profile.email,
                "tenant_id": profile.tenant_id,
                "groups": profile.groups,
                "scope": profile.scope,
            },
        }

    def verify_bearer(self, authorization: str | None, expected_audience: str) -> dict[str, object]:
        if not authorization or not authorization.startswith("Bearer "):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Missing Bearer token",
            )
        token = authorization[len("Bearer ") :].strip()
        try:
            decoded: dict[str, object] = jwt.decode(
                token,
                self._public_pem,
                algorithms=["RS256"],
                audience=expected_audience,
                issuer=self.issuer,
            )
        except jwt.PyJWTError as exc:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=f"Invalid token: {exc}",
            ) from exc
        return decoded
