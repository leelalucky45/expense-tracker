"""A small client for a local Ollama server, the only code that talks to the model.

Ollama's chat API: POST /api/chat with a model name and a list of messages, each with a role
("system" for instructions, "user" for the question, "assistant" for earlier replies). The model
answers with the next assistant message. Nothing leaves this machine: Ollama runs locally.
"""

import json
from collections.abc import Iterator
from functools import lru_cache
from typing import Annotated, Any, Literal, TypedDict

import httpx
from fastapi import Depends, HTTPException, status

from app.config import get_settings


class Message(TypedDict):
    role: Literal["system", "user", "assistant"]
    content: str


class AIUnavailableError(Exception):
    """The model could not answer. Shown to the user as a 503, so keep messages generic."""


class OllamaClient:
    def __init__(
        self,
        base_url: str,
        model: str,
        timeout: float,
        transport: httpx.BaseTransport | None = None,  # tests pass a fake server here
    ) -> None:
        self.model = model
        self.http = httpx.Client(
            base_url=base_url,
            # Connecting is quick or fails; generating an answer on a CPU can take a while.
            timeout=httpx.Timeout(timeout, connect=5.0),
            transport=transport,
        )

    def request_body(
        self,
        messages: list[Message],
        schema: dict[str, Any] | None,
        temperature: float,
        max_tokens: int,
        *,
        stream: bool,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {
            "model": self.model,
            "messages": messages,
            "stream": stream,
            # Reasoning models such as Qwen 3 "think" before answering, which is very slow on a
            # CPU. Models that cannot think ignore this.
            "think": False,
            # Low temperature means less randomness, so answers about money stay consistent.
            # num_predict caps the reply's length in tokens.
            "options": {"temperature": temperature, "num_predict": max_tokens},
        }
        if schema is not None:
            body["format"] = schema  # Ollama constrains the output to match the schema
        return body

    def chat(
        self,
        messages: list[Message],
        *,
        schema: dict[str, Any] | None = None,
        temperature: float = 0.2,
        max_tokens: int = 512,
    ) -> str:
        """Return the model's whole reply. With a JSON schema, the reply is JSON in that shape.

        Never log the messages: they contain the user's financial data.
        """
        body = self.request_body(messages, schema, temperature, max_tokens, stream=False)
        try:
            response = self.http.post("/api/chat", json=body)
            response.raise_for_status()
            content = response.json()["message"]["content"]
        except httpx.TimeoutException as error:
            raise AIUnavailableError("The AI model took too long to answer.") from error
        except (httpx.HTTPError, ValueError, KeyError, TypeError) as error:
            raise AIUnavailableError("The AI model is not available.") from error
        if not isinstance(content, str):
            raise AIUnavailableError("The AI model is not available.")
        return content.strip()

    def stream_chat(
        self, messages: list[Message], *, temperature: float = 0.2, max_tokens: int = 512
    ) -> Iterator[str]:
        """Yield the reply in small pieces as the model writes it.

        With "stream": true, Ollama sends one JSON object per line (NDJSON), each holding the
        next few characters, and a last one with "done": true. If whoever reads this generator
        stops early, the `with` block closes the connection and Ollama stops generating.
        """
        body = self.request_body(messages, None, temperature, max_tokens, stream=True)
        try:
            with self.http.stream("POST", "/api/chat", json=body) as response:
                response.raise_for_status()
                for line in response.iter_lines():
                    if not line.strip():
                        continue
                    chunk = json.loads(line)
                    if "error" in chunk:  # Ollama reports failures mid-stream this way
                        raise AIUnavailableError("The AI model is not available.")
                    text = chunk["message"]["content"]
                    if text:
                        yield text
                    if chunk.get("done"):
                        return
        except httpx.TimeoutException as error:
            raise AIUnavailableError("The AI model took too long to answer.") from error
        except (httpx.HTTPError, ValueError, KeyError, TypeError) as error:
            raise AIUnavailableError("The AI model is not available.") from error
        # The stream ended without "done": the connection was cut.
        raise AIUnavailableError("The AI model is not available.")

    def is_ready(self) -> bool:
        """Whether Ollama is running and has this model downloaded."""
        try:
            response = self.http.get("/api/tags", timeout=3.0)
            response.raise_for_status()
            names = {model["name"] for model in response.json()["models"]}
        except (httpx.HTTPError, ValueError, KeyError, TypeError):
            return False
        # Ollama lists "granite4" as "granite4:latest".
        wanted = self.model if ":" in self.model else f"{self.model}:latest"
        return wanted in names


@lru_cache
def get_client() -> OllamaClient:
    """One shared client, so connections to Ollama are reused."""
    settings = get_settings()
    return OllamaClient(settings.ollama_url, settings.ollama_model, settings.ollama_timeout)


def get_optional_llm() -> OllamaClient | None:
    """The client, or None when AI is turned off."""
    return get_client() if get_settings().ai_enabled else None


def get_llm(llm: Annotated[OllamaClient | None, Depends(get_optional_llm)]) -> OllamaClient:
    """For routes that need the model: AI turned off is a 503, like any unavailable service."""
    if llm is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "AI features are turned off")
    return llm


LLM = Annotated[OllamaClient, Depends(get_llm)]
OptionalLLM = Annotated[OllamaClient | None, Depends(get_optional_llm)]
