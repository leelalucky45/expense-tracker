from datetime import date, datetime
from decimal import Decimal
from enum import StrEnum
from typing import Annotated, Self
from uuid import UUID

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    model_validator,
)


class Category(StrEnum):
    FOOD = "Food"
    TRANSPORT = "Transport"
    SHOPPING = "Shopping"
    BILLS = "Bills"
    HEALTH = "Health"
    ENTERTAINMENT = "Entertainment"
    OTHER = "Other"


def reject_null_characters(value: str) -> str:
    if "\x00" in value:
        raise ValueError("must not contain null characters")  # Postgres cannot store them
    return value


# Decimals are serialized as JSON strings, so money never passes through a float.
Amount = Annotated[Decimal, Field(gt=0, max_digits=12, decimal_places=2)]
SafeText = Annotated[str, AfterValidator(reject_null_characters)]
Description = Annotated[
    SafeText,
    StringConstraints(strip_whitespace=True, max_length=200),
    AfterValidator(lambda value: value or None),
]
ExpenseDate = Annotated[date, Field(ge=date(1900, 1, 1), le=date(2099, 12, 31))]
Month = Annotated[str, Field(pattern=r"^(19|20)[0-9]{2}-(0[1-9]|1[0-2])$", examples=["2026-12"])]


class ExpenseCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    amount: Amount
    category: Category
    description: Description | None = None
    expense_date: ExpenseDate | None = None


class ExpenseUpdate(BaseModel):
    """Only the fields that are sent change. Only description can be cleared with null."""

    model_config = ConfigDict(extra="forbid")

    amount: Amount | None = None
    category: Category | None = None
    description: Description | None = None
    expense_date: ExpenseDate | None = None

    @model_validator(mode="after")
    def check_fields(self) -> Self:
        if not self.model_fields_set:
            raise ValueError("send at least one field to update")
        for name in self.model_fields_set - {"description"}:
            if getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        return self


class ExpenseOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    amount: Decimal
    category: Category
    description: str | None
    expense_date: date
    created_at: datetime
    updated_at: datetime


class ExpensePage(BaseModel):
    items: list[ExpenseOut]
    total: int
    page: int
    page_size: int


class CategoryTotal(BaseModel):
    category: Category
    total: Decimal
    count: int


class Summary(BaseModel):
    month: str
    total: Decimal
    previous_month_total: Decimal
    by_category: list[CategoryTotal]
