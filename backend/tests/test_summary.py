import pytest


def get_summary(user, month):
    response = user.request("GET", "/summary", params={"month": month})
    assert response.status_code == 200
    return response.json()


def test_totals(user, other_user):
    user.add(amount="0.10", category="Food", expense_date="2026-01-01")
    user.add(amount="0.20", category="Food", expense_date="2026-01-31")
    user.add(amount="125000.00", category="Bills", expense_date="2026-01-15")
    user.add(amount="999.99", expense_date="2025-12-31")
    user.add(amount="5.00", expense_date="2025-11-30")
    user.add(amount="7.00", expense_date="2026-02-01")
    other_user.add(amount="1000.00", expense_date="2026-01-15")

    assert get_summary(user, "2026-01") == {
        "month": "2026-01",
        "total": "125000.30",
        "previous_month_total": "999.99",
        "by_category": [
            {"category": "Bills", "total": "125000.00", "count": 1},
            {"category": "Food", "total": "0.30", "count": 2},
        ],
    }


def test_empty_month(user):
    assert get_summary(user, "2026-01") == {
        "month": "2026-01",
        "total": "0.00",
        "previous_month_total": "0.00",
        "by_category": [],
    }


@pytest.mark.parametrize("month", ["1900-01", "2099-12"])
def test_first_and_last_months(user, month):
    user.add(amount="3.00", expense_date=f"{month}-01")
    assert get_summary(user, month)["total"] == "3.00"
    assert user.list(month=month)["total"] == 1


@pytest.mark.parametrize("month", [None, "", "2026", "2026-00", "2026-01-01"])
def test_invalid_month(user, month):
    params = {} if month is None else {"month": month}
    assert user.request("GET", "/summary", params=params).status_code == 422
