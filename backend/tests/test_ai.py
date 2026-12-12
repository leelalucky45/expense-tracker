"""AI tests use a fake Ollama server, except the live ones marked `ollama`."""

import json
import os
from collections.abc import Callable, Iterator
from typing import Any

import httpx
import pytest

from app.ai.llm import AIUnavailableError, OllamaClient, get_optional_llm

Handler = Callable[[httpx.Request], httpx.Response]
CATEGORIES = ["Food", "Transport", "Shopping", "Bills", "Health", "Entertainment", "Other"]


def fake_ollama(handler: Handler, model: str = "granite4:3b") -> OllamaClient:
    return OllamaClient("http://ollama.test", model, 5.0, transport=httpx.MockTransport(handler))


def reply(content: str) -> Handler:
    return lambda _: httpx.Response(
        200, json={"message": {"role": "assistant", "content": content}}
    )


def tags(*names: str) -> Handler:
    return lambda _: httpx.Response(200, json={"models": [{"name": name} for name in names]})


@pytest.fixture
def use_llm(client: Any) -> Iterator[Callable[[OllamaClient | None], None]]:
    """Replace the app's model client, or pass None to turn AI off."""
    from app.main import app

    def use(llm: OllamaClient | None) -> None:
        app.dependency_overrides[get_optional_llm] = lambda: llm

    yield use
    app.dependency_overrides.pop(get_optional_llm, None)


def test_chat_sends_messages_and_returns_reply():
    sent: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(json.loads(request.content))
        return reply("  Hello  ")(request)

    llm = fake_ollama(handler)
    messages = [{"role": "user", "content": "Hi"}]
    assert llm.chat(messages, temperature=0) == "Hello"  # type: ignore[arg-type]

    body = sent[0]
    assert sent[0]["model"] == "granite4:3b"
    assert body["messages"] == messages
    assert (body["stream"], body["think"]) == (False, False)
    assert body["options"]["temperature"] == 0
    assert "format" not in body


def test_chat_sends_json_schema():
    sent: list[dict[str, Any]] = []
    schema = {"type": "object", "properties": {"category": {"enum": CATEGORIES}}}

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(json.loads(request.content))
        return reply('{"category": "Food"}')(request)

    result = fake_ollama(handler).chat([{"role": "user", "content": "Pizza"}], schema=schema)
    assert json.loads(result) == {"category": "Food"}
    assert sent[0]["format"] == schema


def raise_timeout(request: httpx.Request) -> httpx.Response:
    raise httpx.ReadTimeout("slow", request=request)


def raise_connect_error(request: httpx.Request) -> httpx.Response:
    raise httpx.ConnectError("refused", request=request)


@pytest.mark.parametrize(
    ("handler", "message"),
    [
        (raise_timeout, "took too long"),
        (raise_connect_error, "not available"),
        (lambda _: httpx.Response(500, text="model crashed"), "not available"),
        (lambda _: httpx.Response(404, json={"error": "model not found"}), "not available"),
        (lambda _: httpx.Response(200, text="not json"), "not available"),
        (lambda _: httpx.Response(200, json={"unexpected": True}), "not available"),
        (lambda _: httpx.Response(200, json={"message": {"content": None}}), "not available"),
    ],
)
def test_chat_failures_raise_a_generic_error(handler, message):
    with pytest.raises(AIUnavailableError, match=message) as caught:
        fake_ollama(handler).chat([{"role": "user", "content": "Hi"}])
    assert "crashed" not in str(caught.value)  # Ollama's own error text is never shown


@pytest.mark.parametrize(
    ("model", "handler", "ready"),
    [
        ("granite4:3b", tags("qwen3:1.7b", "granite4:3b"), True),
        ("granite4", tags("granite4:latest"), True),
        ("granite4:3b", tags("qwen3:1.7b"), False),  # model not downloaded
        ("granite4:3b", raise_connect_error, False),  # Ollama not running
        ("granite4:3b", lambda _: httpx.Response(200, text="oops"), False),
    ],
)
def test_is_ready(model, handler, ready):
    assert fake_ollama(handler, model).is_ready() is ready


def test_status_requires_login(client):
    assert client.get("/api/v1/ai/status").status_code == 401


def test_status_when_ai_is_off(user, use_llm):
    use_llm(None)
    response = user.request("GET", "/ai/status")
    assert response.json() == {"enabled": False, "ready": False, "model": None, "browser": True}


@pytest.mark.parametrize(("handler", "ready"), [(tags("granite4:3b"), True), (tags(), False)])
def test_status_when_ai_is_on(user, use_llm, handler, ready):
    use_llm(fake_ollama(handler))
    response = user.request("GET", "/ai/status")
    assert response.json() == {
        "enabled": True,
        "ready": ready,
        "model": "granite4:3b",
        "browser": True,
    }


def test_ai_errors_become_503(client, user, use_llm):
    """Routes that need the model return 503 when AI is off or the model fails."""
    from app.ai.llm import LLM
    from app.main import app

    def needs_model(llm: LLM) -> str:
        return llm.chat([{"role": "user", "content": "Hi"}])

    app.add_api_route("/api/v1/ai/test-only", needs_model)
    try:
        use_llm(None)
        response = user.request("GET", "/ai/test-only")
        assert (response.status_code, response.json()) == (
            503,
            {"detail": "AI features are turned off"},
        )

        use_llm(fake_ollama(raise_connect_error))
        response = user.request("GET", "/ai/test-only")
        assert (response.status_code, response.json()) == (
            503,
            {"detail": "The AI model is not available."},
        )
    finally:
        app.router.routes.pop()


live = pytest.mark.skipif(
    os.environ.get("RUN_OLLAMA_TESTS") != "1", reason="set RUN_OLLAMA_TESTS=1 to use real Ollama"
)


@pytest.fixture
def real_llm() -> OllamaClient:
    model = os.environ.get("OLLAMA_MODEL", "granite4:3b")
    llm = OllamaClient("http://127.0.0.1:11434", model, 180.0)
    if not llm.is_ready():
        pytest.fail(f"Ollama is not running, or `ollama pull {model}` is needed")
    return llm


@pytest.mark.ollama
@live
def test_live_chat(real_llm):
    answer = real_llm.chat([{"role": "user", "content": "Reply with only the word: pong"}])
    assert "pong" in answer.lower()


@pytest.mark.ollama
@live
def test_live_json_schema(real_llm):
    schema = {
        "type": "object",
        "properties": {"category": {"type": "string", "enum": CATEGORIES}},
        "required": ["category"],
    }
    answer = real_llm.chat(
        [
            {"role": "system", "content": "Classify the expense. Reply in JSON."},
            {"role": "user", "content": "Uber ride to the office"},
        ],
        schema=schema,
        temperature=0,
    )
    assert json.loads(answer)["category"] in CATEGORIES
