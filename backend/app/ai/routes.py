from collections.abc import Iterator
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.ai.categorize import suggest
from app.ai.chat import (
    OFF_TOPIC_REPLY,
    PLAN_SCHEMA,
    answer_messages,
    build_facts,
    check_plan,
    event,
    make_plan,
    planner_messages,
)
from app.ai.llm import LLM, AIUnavailableError, Message, OllamaClient, OptionalLLM
from app.ai.schemas import (
    CategorizeRequest,
    CategorySuggestion,
    ChatRequest,
    PrepareAnswerRequest,
    PreparedAnswer,
    PreparedPlan,
)
from app.auth import UserId
from app.config import get_settings
from app.database import get_engine
from app.routes import today_for_user

router = APIRouter(prefix="/api/v1/ai", tags=["ai"])


class AIStatus(BaseModel):
    enabled: bool  # AI_ENABLED is set
    ready: bool  # Ollama is running and the model is downloaded
    model: str | None
    browser: bool  # the chatbot may run its model in the browser instead


@router.get("/status")
def ai_status(_: UserId, llm: OptionalLLM) -> AIStatus:
    """Lets the frontend show AI features only when they work. Needs a login like every route."""
    browser = get_settings().browser_ai_enabled
    if llm is None:
        return AIStatus(enabled=False, ready=False, model=None, browser=browser)
    return AIStatus(enabled=True, ready=llm.is_ready(), model=llm.model, browser=browser)


def stream_answer(llm: OllamaClient, messages: list[Message], scope: str) -> Iterator[str]:
    yield event("scope", text=scope)
    try:
        for text in llm.stream_chat(messages, max_tokens=300):
            yield event("token", text=text)
    except AIUnavailableError as error:
        # The 200 status has already been sent, so report the failure inside the stream.
        yield event("error", message=str(error))
        return
    yield event("done")


@router.post("/chat", response_class=StreamingResponse)
def chat(
    body: ChatRequest,
    user_id: UserId,
    llm: LLM,
    today: Annotated[date, Depends(today_for_user)],
) -> StreamingResponse:
    """Answer a question about the user's own expenses, as a stream of NDJSON events:
    {"type": "scope"} says what was looked at, then "token" events carry the answer's text,
    then "done", or "error" if the model fails partway.
    """
    plan = make_plan(llm, body, today)  # a model failure here is a normal 503
    if plan.topic == "other":
        # Small models ignore "only talk about expenses" rules, so off-topic questions get a
        # fixed reply from code, without asking the model to write anything.
        lines = [event("token", text=OFF_TOPIC_REPLY), event("done")]
        return StreamingResponse(iter(lines), media_type="application/x-ndjson")

    # A short-lived session, not SessionDep: that one would stay open until the whole streamed
    # answer is sent, holding one of the few database connections for many seconds.
    with Session(get_engine()) as session:
        facts, scope = build_facts(session, user_id, plan, today)

    return StreamingResponse(
        stream_answer(llm, answer_messages(body, facts), scope),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )


@router.post("/categorize")
def categorize(body: CategorizeRequest, user_id: UserId, llm: OptionalLLM) -> CategorySuggestion:
    """Suggest a category for a description. Works with AI off too, from the user's history.

    Never fails because of the model: with no confident answer, category is null.
    """
    return suggest(lambda: Session(get_engine()), llm, user_id, body.description)


# Browser mode: the model runs on the user's device (WebGPU), and this server only prepares
# prompts. Everything that touches data stays here: the plan from the browser is untrusted text,
# checked exactly like Ollama's, and facts come only from the logged-in user's expenses.


def require_browser_ai() -> None:
    if not get_settings().browser_ai_enabled:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "AI features are turned off")


BrowserAI = Depends(require_browser_ai)


@router.post("/prepare-plan", dependencies=[BrowserAI])
def prepare_plan(
    body: ChatRequest, _: UserId, today: Annotated[date, Depends(today_for_user)]
) -> PreparedPlan:
    """Step 1: the planner prompt. It contains the question and today's date, but no data."""
    return PreparedPlan(messages=planner_messages(body, today), schema_=PLAN_SCHEMA)


@router.post("/prepare-answer", dependencies=[BrowserAI])
def prepare_answer(
    body: PrepareAnswerRequest,
    user_id: UserId,
    today: Annotated[date, Depends(today_for_user)],
) -> PreparedAnswer:
    """Step 2: check the browser's plan, then compute the facts for this user only."""
    plan = check_plan(body.plan, body, today)
    if plan.topic == "other":
        return PreparedAnswer(reply=OFF_TOPIC_REPLY)
    with Session(get_engine()) as session:
        facts, scope = build_facts(session, user_id, plan, today)
    return PreparedAnswer(scope=scope, messages=answer_messages(body, facts))
