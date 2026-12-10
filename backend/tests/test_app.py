import psycopg
import pytest

from app.config import Settings


def test_health(client):
    response = client.get("/health")
    assert (response.status_code, response.json()) == (200, {"status": "ok"})


@pytest.mark.parametrize(
    ("origin", "allowed"),
    [
        ("http://localhost:5173", True),
        ("http://127.0.0.1:4173", True),
        ("https://expenses.example.com", True),
        ("https://evil.example.com", False),
        ("http://localhost.evil.com", False),
        ("http://localhost:5173.evil.com", False),
    ],
)
def test_cors(client, origin, allowed):
    response = client.options(
        "/api/v1/expenses",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "PATCH",
            "Access-Control-Request-Headers": "authorization,content-type,x-time-zone",
        },
    )
    assert response.headers.get("access-control-allow-origin") == (origin if allowed else None)


def settings(database_url):
    return Settings(database_url=database_url, supabase_url="https://ref.supabase.co/")


def test_remote_databases_use_ssl():
    remote = settings("postgresql://user:p%40ss@pooler.supabase.com:5432/postgres").sqlalchemy_url
    assert remote.drivername == "postgresql+psycopg"
    assert remote.query["sslmode"] == "require"
    assert remote.password == "p@ss"

    strict = settings("postgres://u:p@pooler.supabase.com/postgres?sslmode=verify-full")
    assert strict.sqlalchemy_url.query["sslmode"] == "verify-full"
    assert "sslmode" not in settings("postgresql://u:p@localhost/postgres").sqlalchemy_url.query


def test_issuer_ignores_trailing_slash():
    assert settings("postgresql://localhost/x").issuer == "https://ref.supabase.co/auth/v1"


def test_row_level_security_has_no_policies(db):
    enabled = db.execute(
        "select relrowsecurity from pg_class where oid = 'public.expenses'::regclass"
    ).fetchone()
    policies = db.execute("select count(*) from pg_policies where tablename = 'expenses'")
    assert enabled == (True,)
    assert policies.fetchone() == (0,)


@pytest.mark.parametrize("role", ["anon", "authenticated"])
def test_public_roles_cannot_read_the_table(db, role):
    db.execute(f"set role {role}")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        db.execute("select * from public.expenses")


def test_deleting_a_user_deletes_their_expenses(db, user):
    user.add()
    db.execute("delete from auth.users where id = %s", [user.id])
    assert user.list()["total"] == 0
