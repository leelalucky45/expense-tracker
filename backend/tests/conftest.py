"""Tests run against real Postgres, using the real migration and a local JWKS server."""

import json
import os
import threading
import time
from collections.abc import Callable, Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import jwt
import psycopg
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient
from sqlalchemy import make_url

MIGRATIONS = Path(__file__).parents[2] / "supabase" / "migrations"
SERVER_URL = make_url(
    os.environ.get("TEST_DATABASE_URL", "postgresql://postgres:postgres@127.0.0.1:54329/postgres")
)
DATABASE = f"expense_test_{uuid4().hex[:12]}"
KEY_ID = "test-key"
SIGNING_KEY = ec.generate_private_key(ec.SECP256R1())

# The parts of Supabase that the migration depends on.
SUPABASE_STUB = """
do $$ begin
  if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select from pg_roles where rolname = 'authenticated') then
    create role authenticated;
  end if;
end $$;
create schema auth;
create table auth.users (id uuid primary key);
grant usage on schema public to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
"""


def dsn(database: str | None = None) -> str:
    url = SERVER_URL.set(database=database) if database else SERVER_URL
    return url.render_as_string(hide_password=False)


class JWKSHandler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        if self.path != "/auth/v1/.well-known/jwks.json":
            self.send_error(404)
            return
        public_jwk = json.loads(jwt.algorithms.ECAlgorithm.to_jwk(SIGNING_KEY.public_key()))
        body = json.dumps({"keys": [{**public_jwk, "kid": KEY_ID, "alg": "ES256", "use": "sig"}]})
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(body.encode())

    def log_message(self, *args: object) -> None:
        pass


@pytest.fixture(scope="session")
def supabase_url() -> Iterator[str]:
    server = HTTPServer(("127.0.0.1", 0), JWKSHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()


@pytest.fixture(scope="session")
def database() -> Iterator[str]:
    if SERVER_URL.host not in {"localhost", "127.0.0.1"}:
        pytest.exit("TEST_DATABASE_URL must point to a local server", returncode=1)
    with psycopg.connect(dsn(), autocommit=True) as admin:
        admin.execute(f'create database "{DATABASE}"')
    try:
        with psycopg.connect(dsn(DATABASE), autocommit=True) as connection:
            connection.execute(SUPABASE_STUB)
            for migration in sorted(MIGRATIONS.glob("*.sql")):
                connection.execute(migration.read_text())
        yield dsn(DATABASE)
    finally:
        with psycopg.connect(dsn(), autocommit=True) as admin:
            admin.execute(f'drop database "{DATABASE}" with (force)')


@pytest.fixture(scope="session")
def client(database: str, supabase_url: str) -> Iterator[TestClient]:
    os.environ["DATABASE_URL"] = database
    os.environ["SUPABASE_URL"] = supabase_url
    os.environ["ALLOWED_ORIGINS"] = "https://expenses.example.com/"
    from app.database import get_engine
    from app.main import app

    with TestClient(app) as test_client:
        yield test_client
    get_engine().dispose()


@pytest.fixture
def db(database: str) -> Iterator[psycopg.Connection]:
    with psycopg.connect(database, autocommit=True) as connection:
        yield connection


MakeToken = Callable[..., str]


@pytest.fixture
def make_token(supabase_url: str) -> MakeToken:
    def make(user_id: object, *, key: Any = SIGNING_KEY, kid: str = KEY_ID, **claims: Any) -> str:
        """Sign a Supabase-style token. Pass a claim as None to leave it out."""
        payload = {
            "sub": str(user_id),
            "aud": "authenticated",
            "iss": f"{supabase_url}/auth/v1",
            "exp": int(time.time()) + 3600,
            **claims,
        }
        payload = {name: value for name, value in payload.items() if value is not None}
        return jwt.encode(payload, key, algorithm="ES256", headers={"kid": kid})

    return make


class User:
    """An API client that is logged in as one user."""

    def __init__(self, client: TestClient, user_id: UUID, token: str) -> None:
        self.client, self.id = client, user_id
        self.headers = {"Authorization": f"Bearer {token}"}

    def request(self, method: str, path: str, **kwargs: Any) -> Any:
        headers = {**self.headers, **kwargs.pop("headers", {})}
        return self.client.request(method, f"/api/v1{path}", headers=headers, **kwargs)

    def add(self, **fields: Any) -> dict[str, Any]:
        body = {"amount": "100.00", "category": "Food", "expense_date": "2026-03-15", **fields}
        response = self.request("POST", "/expenses", json=body)
        assert response.status_code == 201, response.text
        return response.json()

    def list(self, **params: Any) -> dict[str, Any]:
        response = self.request("GET", "/expenses", params=params)
        assert response.status_code == 200, response.text
        return response.json()


@pytest.fixture
def make_user(client: TestClient, db: psycopg.Connection, make_token: MakeToken) -> Any:
    def make() -> User:
        user_id = uuid4()
        db.execute("insert into auth.users (id) values (%s)", [user_id])
        return User(client, user_id, make_token(user_id))

    return make


@pytest.fixture
def user(make_user: Any) -> User:
    return make_user()


@pytest.fixture
def other_user(make_user: Any) -> User:
    return make_user()
