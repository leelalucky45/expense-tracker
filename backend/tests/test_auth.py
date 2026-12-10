import time
from uuid import uuid4

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec

from app import auth

ENDPOINTS = [
    ("GET", "/expenses"),
    ("POST", "/expenses"),
    ("PATCH", f"/expenses/{uuid4()}"),
    ("DELETE", f"/expenses/{uuid4()}"),
    ("GET", "/summary?month=2026-03"),
]


def get_expenses(client, token):
    return client.get("/api/v1/expenses", headers={"Authorization": f"Bearer {token}"})


@pytest.mark.parametrize(("method", "path"), ENDPOINTS)
def test_every_endpoint_requires_a_token(client, method, path):
    response = client.request(method, f"/api/v1{path}")
    assert response.status_code == 401
    assert response.headers["WWW-Authenticate"] == "Bearer"


def test_valid_token_is_accepted(client, make_token):
    assert get_expenses(client, make_token(uuid4())).status_code == 200


@pytest.mark.parametrize(
    "claims",
    [
        {"exp": int(time.time()) - 60},
        {"exp": None},
        {"iss": "https://attacker.example.com/auth/v1"},
        {"iss": None},
        {"aud": "anon"},
        {"aud": None},
        {"sub": "not-a-uuid"},
        {"sub": None},
    ],
    ids=str,
)
def test_bad_claims_are_rejected(client, make_token, claims):
    assert get_expenses(client, make_token(uuid4(), **claims)).status_code == 401


def test_bad_signatures_are_rejected(client, make_token):
    attacker_key = ec.generate_private_key(ec.SECP256R1())
    assert get_expenses(client, make_token(uuid4(), key=attacker_key)).status_code == 401
    assert get_expenses(client, make_token(uuid4(), kid="unknown")).status_code == 401
    assert get_expenses(client, "not-a-token").status_code == 401


@pytest.mark.parametrize("algorithm", ["HS256", "none"])
def test_unsafe_algorithms_are_rejected(client, supabase_url, algorithm):
    payload = {
        "sub": str(uuid4()),
        "aud": "authenticated",
        "iss": f"{supabase_url}/auth/v1",
        "exp": int(time.time()) + 3600,
    }
    key = "a-shared-secret-of-a-sensible-length" if algorithm == "HS256" else None
    token = jwt.encode(payload, key, algorithm=algorithm, headers={"kid": "test-key"})
    assert get_expenses(client, token).status_code == 401


def test_jwks_outage_is_not_reported_as_a_bad_token(client, make_token, monkeypatch):
    broken = jwt.PyJWKClient("http://127.0.0.1:1/jwks.json", timeout=1)
    monkeypatch.setattr(auth, "get_jwks_client", lambda: broken)
    assert get_expenses(client, make_token(uuid4())).status_code == 503


def test_deleted_account_cannot_add_expenses(client, make_token):
    response = client.post(
        "/api/v1/expenses",
        headers={"Authorization": f"Bearer {make_token(uuid4())}"},
        json={"amount": "1.00", "category": "Food"},
    )
    assert response.status_code == 401
