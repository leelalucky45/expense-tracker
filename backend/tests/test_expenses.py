from datetime import datetime
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest


def test_create_and_read(user):
    created = user.add(amount="125000.50", category="Bills", description="  Rent  ")
    assert created["amount"] == "125000.50"
    assert created["category"] == "Bills"
    assert created["description"] == "Rent"
    assert created["expense_date"] == "2026-03-15"
    assert "user_id" not in created
    assert user.list() == {"items": [created], "total": 1, "page": 1, "page_size": 20}


def test_optional_fields(user):
    assert user.add(description="   ")["description"] is None
    assert user.add(description=None)["description"] is None
    assert user.add(amount=10)["amount"] == "10.00"
    assert user.add(amount="9999999999.99")["amount"] == "9999999999.99"
    assert user.add(description="₹" * 200)["description"] == "₹" * 200


def test_date_defaults_to_today_in_the_users_time_zone(user):
    # These zones are 25 hours apart, so their dates always differ.
    dates = set()
    for zone in ("Pacific/Kiritimati", "Pacific/Pago_Pago"):
        before = datetime.now(ZoneInfo(zone)).date().isoformat()
        response = user.request(
            "POST",
            "/expenses",
            json={"amount": "1", "category": "Food"},
            headers={"X-Time-Zone": zone},
        )
        after = datetime.now(ZoneInfo(zone)).date().isoformat()
        assert response.json()["expense_date"] in {before, after}
        dates.add(response.json()["expense_date"])
    assert len(dates) == 2


@pytest.mark.parametrize("zone", ["Mars/Olympus", "../etc/passwd", "", "Asia"])
def test_unknown_time_zone(user, zone):
    response = user.request(
        "POST",
        "/expenses",
        json={"amount": "1", "category": "Food"},
        headers={"X-Time-Zone": zone},
    )
    assert response.status_code == 422


def test_update_changes_only_the_fields_sent(user):
    created = user.add(description="Lunch")
    path = f"/expenses/{created['id']}"

    updated = user.request("PATCH", path, json={"amount": "250.75"}).json()
    assert updated["updated_at"] > created["updated_at"]
    assert updated == {**created, "amount": "250.75", "updated_at": updated["updated_at"]}

    changes = {"category": "Health", "description": None, "expense_date": "2026-04-01"}
    updated = user.request("PATCH", path, json=changes).json()
    assert {name: updated[name] for name in changes} == changes
    assert user.list()["items"] == [updated]


def test_delete(user):
    path = f"/expenses/{user.add()['id']}"
    response = user.request("DELETE", path)
    assert (response.status_code, response.content) == (204, b"")
    assert user.list()["total"] == 0
    assert user.request("DELETE", path).status_code == 404


INVALID_FIELDS = [
    {"amount": "0"},
    {"amount": "-5"},
    {"amount": "1.001"},
    {"amount": "10000000000.00"},
    {"amount": "abc"},
    {"amount": "NaN"},
    {"amount": "Infinity"},
    {"amount": None},
    {"category": "Travel"},
    {"category": "food"},
    {"category": None},
    {"description": "x" * 201},
    {"description": "null\x00character"},
    {"expense_date": "2026-02-30"},
    {"expense_date": "0001-01-01"},
    {"user_id": str(uuid4())},
]


@pytest.mark.parametrize("fields", INVALID_FIELDS, ids=lambda fields: str(fields)[:40])
def test_invalid_input(user, fields):
    valid = {"amount": "1.00", "category": "Food"}
    assert user.request("POST", "/expenses", json={**valid, **fields}).status_code == 422

    created = user.add()
    response = user.request("PATCH", f"/expenses/{created['id']}", json=fields)
    assert response.status_code == 422
    assert user.list()["items"] == [created]


def test_malformed_requests(user):
    created = user.add()
    assert user.request("POST", "/expenses", json={}).status_code == 422
    assert user.request("PATCH", f"/expenses/{created['id']}", json={}).status_code == 422
    assert user.request("DELETE", "/expenses/not-a-uuid").status_code == 422
    for body in ('{"amount": NaN, "category": "Food"}', '{"amount": ', "[]"):
        response = user.request(
            "POST", "/expenses", content=body, headers={"Content-Type": "application/json"}
        )
        assert response.status_code == 422


def test_missing_expense(user):
    path = f"/expenses/{uuid4()}"
    assert user.request("PATCH", path, json={"amount": "1"}).status_code == 404
    assert user.request("DELETE", path).status_code == 404


def test_users_cannot_access_each_others_expenses(user, other_user):
    private = user.add(description="Private")
    path = f"/expenses/{private['id']}"

    assert other_user.list()["items"] == []
    assert other_user.list(search="Private", month="2026-03")["total"] == 0
    assert other_user.request("PATCH", path, json={"amount": "1"}).status_code == 404
    assert other_user.request("DELETE", path).status_code == 404
    summary = other_user.request("GET", "/summary", params={"month": "2026-03"}).json()
    assert summary["total"] == "0.00"
    assert summary["by_category"] == []

    assert user.list()["items"] == [private]


def test_filters(user):
    user.add(expense_date="2026-02-28", description="February")
    first = user.add(expense_date="2026-03-01", description="Auto to office", category="Transport")
    last = user.add(expense_date="2026-03-31", description="Office lunch")
    user.add(expense_date="2026-04-01", description="April")

    def ids(**params):
        return [item["id"] for item in user.list(**params)["items"]]

    assert ids(month="2026-03") == [last["id"], first["id"]]
    assert ids(month="2026-03", search=" OFFICE ") == [last["id"], first["id"]]
    assert ids(month="2026-03", search="office", category="Transport") == [first["id"]]
    assert ids(category="Bills") == []
    assert len(ids(search="  ")) == 4


def test_search_treats_wildcards_as_text(user):
    discount = user.add(description="50% off_sale")
    user.add(description="Groceries")
    for search in ("%", "_", "50% off_"):
        assert [item["id"] for item in user.list(search=search)["items"]] == [discount["id"]]
    assert user.list(search="\\")["total"] == 0


def test_pagination_returns_every_expense_once(user):
    created = [user.add()["id"] for _ in range(5)]
    pages = [user.list(page=page, page_size=2) for page in (1, 2, 3, 4)]
    assert [len(page["items"]) for page in pages] == [2, 2, 1, 0]
    assert {page["total"] for page in pages} == {5}
    assert [item["id"] for page in pages for item in page["items"]] == created[::-1]


@pytest.mark.parametrize(
    "params",
    [
        {"month": "2026-13"},
        {"month": "2026-3"},
        {"month": "0000-01"},
        {"category": "Travel"},
        {"page": 0},
        {"page": 10**20},
        {"page_size": 101},
        {"search": "x" * 201},
        {"search": "\x00"},
    ],
    ids=lambda params: str(params)[:40],
)
def test_invalid_filters(user, params):
    assert user.request("GET", "/expenses", params=params).status_code == 422
