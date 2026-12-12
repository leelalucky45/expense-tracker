"""Category suggestions: the user's own history first, then the model.

1. History (plain SQL, no AI, works even when AI is off): if the user saved this description
   before, suggest the category they used most. Then try descriptions with the same first word,
   so "Swiggy dinner" learns from "Swiggy lunch".
2. Model: for descriptions never seen before, the model picks one of the 7 categories. The JSON
   schema's enum becomes a grammar inside Ollama, so it cannot answer anything else.
"""

import json
from typing import Any
from uuid import UUID

from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.ai.llm import AIUnavailableError, Message, OllamaClient
from app.ai.schemas import CategorySuggestion
from app.models import Expense
from app.schemas import Category

CATEGORY_HINTS = """Food: meals, groceries, snacks, drinks, restaurants, food delivery.
Transport: cabs, autos, fuel, metro, buses, trains, flights, tolls, parking.
Shopping: clothes, shoes, gadgets, gifts, household items, online shopping.
Bills: rent, utilities, phone and internet recharges, insurance, loan payments.
Health: medicine, pharmacies, doctors, lab tests, dental care, fitness.
Entertainment: movies, streaming, music, games, events, outings.
Other: anything that fits none of the above."""

SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {"category": {"type": "string", "enum": [c.value for c in Category]}},
    "required": ["category"],
}

# First words too common to say anything about the category.
COMMON_WORDS = {
    "new", "the", "for", "and", "with", "from", "monthly", "weekly", "daily", "paid",
    "payment", "bill", "online", "order", "extra", "misc", "some",
}  # fmt: skip


def normalize(text: str) -> str:
    return " ".join(text.lower().split())


def normalized_description() -> Any:
    """The same normalization as normalize(), done by Postgres."""
    return func.lower(func.trim(func.regexp_replace(Expense.description, r"\s+", " ", "g")))


def most_used(session: Session, user_id: UUID, condition: Any) -> Category | None:
    """The category this user chose most for matching expenses, if it is a clear majority."""
    count = func.count()
    rows = session.execute(
        select(Expense.category, count)
        .where(Expense.user_id == user_id, condition)  # only this user's expenses
        .group_by(Expense.category)
        .order_by(count.desc(), func.max(Expense.expense_date).desc())
    ).all()
    if not rows:
        return None
    category, top = rows[0]
    # Need at least 60% agreement, so a mixed history ("Amazon" as both Shopping and
    # Entertainment) is left to the model instead of guessed.
    return Category(category) if top / sum(n for _, n in rows) >= 0.6 else None


def from_history(session: Session, user_id: UUID, description: str) -> Category | None:
    text = normalize(description)
    exact = most_used(session, user_id, normalized_description() == text)
    if exact:
        return exact
    first = text.split()[0] if text else ""
    if len(first) < 3 or first in COMMON_WORDS or not first.isalpha():
        return None
    # "swiggy" matches "swiggy lunch" but not "swiggyx": the first word must end there.
    same_first_word = normalized_description().startswith(first + " ", autoescape=True)
    return most_used(session, user_id, same_first_word | (normalized_description() == first))


def recent_examples(session: Session, user_id: UUID, limit: int = 5) -> list[tuple[str, str]]:
    """The user's latest distinct descriptions with their categories, as examples for the model."""
    latest = func.max(Expense.created_at)
    rows = session.execute(
        select(Expense.description, Expense.category)
        .where(Expense.user_id == user_id, Expense.description.is_not(None))
        .group_by(Expense.description, Expense.category)
        .order_by(latest.desc())
        .limit(limit)
    )
    return [(description, category) for description, category in rows if description]


def build_messages(description: str, examples: list[tuple[str, str]]) -> list[Message]:
    """System instructions, then examples as earlier question-and-answer turns ("few-shot"),
    then the description to classify. Descriptions are JSON-quoted: they are data."""
    messages: list[Message] = [
        {
            "role": "system",
            "content": "Classify the expense description into exactly one category.\n"
            f"{CATEGORY_HINTS}\nReply in JSON.",
        }
    ]
    for text, category in examples:
        messages.append({"role": "user", "content": json.dumps(text, ensure_ascii=False)})
        messages.append({"role": "assistant", "content": json.dumps({"category": category})})
    messages.append({"role": "user", "content": json.dumps(description, ensure_ascii=False)})
    return messages


def parse_category(text: str) -> Category | None:
    try:
        return CategorySuggestion.model_validate({**json.loads(text), "source": "ai"}).category
    except (ValueError, TypeError, ValidationError):
        return None


def from_model(
    llm: OllamaClient, description: str, examples: list[tuple[str, str]]
) -> Category | None:
    messages = build_messages(description, examples)
    return parse_category(llm.chat(messages, schema=SCHEMA, temperature=0, max_tokens=20))


def suggest(
    session_factory: Any, llm: OllamaClient | None, user_id: UUID, description: str
) -> CategorySuggestion:
    """`session_factory` opens a short-lived session, closed before the slow model call."""
    with session_factory() as session:
        remembered = from_history(session, user_id, description)
        examples = recent_examples(session, user_id) if llm and not remembered else []
    if remembered:
        return CategorySuggestion(category=remembered, source="history")
    if llm is None:
        return CategorySuggestion(category=None, source=None)
    try:
        category = from_model(llm, description, examples)
    except AIUnavailableError:
        category = None  # a suggestion is optional: fail quietly, the form still works
    return CategorySuggestion(category=category, source="ai" if category else None)
