from typing import Annotated, Literal, get_args

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints

from app.schemas import Category, SafeText, reject_null_characters

# Short limits keep prompts small, which matters a lot for speed on a CPU.
# Constraints go straight on str: layered on SafeText, Pydantic checked the length before
# stripping, so a message of only spaces got through.
Question = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=500),
    AfterValidator(reject_null_characters),
]
TurnText = Annotated[SafeText, StringConstraints(max_length=2000)]


class ChatTurn(BaseModel):
    """An earlier message, sent back by the browser. Nothing is stored on the server."""

    model_config = ConfigDict(extra="forbid")

    role: Literal["user", "assistant"]
    content: TurnText


class ChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    message: Question
    history: Annotated[list[ChatTurn], Field(max_length=6)] = []


# Period labels the model may choose. Python turns them into dates, because small models get
# date arithmetic wrong.
Period = Literal[
    "this_month",
    "last_month",
    "specific_month",
    "last_3_months",
    "this_year",
    "last_year",
    "all_time",
]
PERIODS: tuple[str, ...] = get_args(Period)


class ChatPlan(BaseModel):
    """What to look up, chosen by the model and validated here before any query runs."""

    topic: Literal["spending", "other"] = "spending"
    period: Period = "this_month"
    month: str | None = None  # YYYY-MM, used only with specific_month
    category: Category | None = None
    search: Annotated[str, StringConstraints(max_length=50)] | None = None


class CategorizeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    description: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=2, max_length=200),
        AfterValidator(reject_null_characters),
    ]


class CategorySuggestion(BaseModel):
    category: Category | None  # None: no confident suggestion
    source: Literal["history", "ai"] | None
