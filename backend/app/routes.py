from datetime import date, datetime
from decimal import Decimal
from typing import Annotated
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from fastapi.exceptions import RequestValidationError
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth import UserId, unauthorized
from app.database import SessionDep
from app.models import Expense
from app.schemas import (
    Category,
    CategoryTotal,
    ExpenseCreate,
    ExpenseOut,
    ExpensePage,
    ExpenseUpdate,
    Month,
    SafeText,
    Summary,
)

router = APIRouter(prefix="/api/v1")

DEFAULT_TIME_ZONE = "Asia/Kolkata"


def month_start(month: str) -> date:
    return date.fromisoformat(f"{month}-01")


def add_month(start: date, step: int) -> date:
    """Move the first day of a month forwards or backwards by `step` months."""
    index = start.year * 12 + start.month - 1 + step
    return date(index // 12, index % 12 + 1, 1)


def today_for_user(
    x_time_zone: Annotated[str, Header(description="IANA time zone name")] = DEFAULT_TIME_ZONE,
) -> date:
    try:
        return datetime.now(ZoneInfo(x_time_zone)).date()
    except (OSError, ValueError, KeyError) as error:
        raise RequestValidationError(
            [
                {
                    "type": "value_error",
                    "loc": ("header", "x-time-zone"),
                    "msg": "Unknown time zone",
                }
            ]
        ) from error


def get_owned_expense(session: Session, user_id: UUID, expense_id: UUID) -> Expense:
    """Return 404 for both missing expenses and other users', so IDs reveal nothing."""
    expense = session.scalar(
        select(Expense).where(Expense.id == expense_id, Expense.user_id == user_id)
    )
    if expense is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Expense not found")
    return expense


@router.get("/expenses")
def list_expenses(
    user_id: UserId,
    session: SessionDep,
    month: Month | None = None,
    category: Category | None = None,
    search: Annotated[SafeText | None, Query(max_length=200)] = None,
    page: Annotated[int, Query(ge=1, le=1_000_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
) -> ExpensePage:
    conditions = [Expense.user_id == user_id]
    if month:
        start = month_start(month)
        conditions += [Expense.expense_date >= start, Expense.expense_date < add_month(start, 1)]
    if category:
        conditions.append(Expense.category == category)
    if search and search.strip():
        conditions.append(Expense.description.icontains(search.strip(), autoescape=True))

    total = session.scalar(select(func.count()).select_from(Expense).where(*conditions)) or 0
    expenses = session.scalars(
        select(Expense)
        .where(*conditions)
        .order_by(Expense.expense_date.desc(), Expense.created_at.desc(), Expense.id)
        .limit(page_size)
        .offset((page - 1) * page_size)
    )
    return ExpensePage(
        items=[ExpenseOut.model_validate(expense) for expense in expenses],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post("/expenses", status_code=status.HTTP_201_CREATED)
def create_expense(
    body: ExpenseCreate,
    user_id: UserId,
    session: SessionDep,
    today: Annotated[date, Depends(today_for_user)],
) -> ExpenseOut:
    expense = Expense(
        user_id=user_id,
        amount=body.amount,
        category=body.category,
        description=body.description,
        expense_date=body.expense_date or today,
    )
    session.add(expense)
    try:
        session.commit()
    except IntegrityError as error:
        # Input is already validated, so a foreign key error means the account was
        # deleted while its access token was still valid.
        if getattr(error.orig, "sqlstate", None) == "23503":
            raise unauthorized() from error
        raise
    return ExpenseOut.model_validate(expense)


@router.patch("/expenses/{expense_id}")
def update_expense(
    expense_id: UUID, body: ExpenseUpdate, user_id: UserId, session: SessionDep
) -> ExpenseOut:
    expense = get_owned_expense(session, user_id, expense_id)
    for field, value in body.model_dump(exclude_unset=True).items():
        setattr(expense, field, value)
    session.commit()
    return ExpenseOut.model_validate(expense)


@router.delete("/expenses/{expense_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_expense(expense_id: UUID, user_id: UserId, session: SessionDep) -> None:
    session.delete(get_owned_expense(session, user_id, expense_id))
    session.commit()


@router.get("/summary")
def get_summary(month: Month, user_id: UserId, session: SessionDep) -> Summary:
    start = month_start(month)
    total = func.sum(Expense.amount)
    by_category = [
        CategoryTotal(category=Category(category), total=amount, count=count)
        for category, amount, count in session.execute(
            select(Expense.category, total, func.count())
            .where(
                Expense.user_id == user_id,
                Expense.expense_date >= start,
                Expense.expense_date < add_month(start, 1),
            )
            .group_by(Expense.category)
            .order_by(total.desc(), Expense.category)
        )
    ]
    previous_total = session.scalar(
        select(total).where(
            Expense.user_id == user_id,
            Expense.expense_date >= add_month(start, -1),
            Expense.expense_date < start,
        )
    )
    zero = Decimal("0.00")
    return Summary(
        month=month,
        total=sum((row.total for row in by_category), zero),
        previous_month_total=previous_total or zero,
        by_category=by_category,
    )
