from functools import lru_cache

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import URL, make_url

LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str
    supabase_url: str
    allowed_origins: str = ""

    # Local AI with Ollama. Off unless AI_ENABLED=true, so production runs without a model.
    ai_enabled: bool = False
    ollama_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "qwen3:1.7b"
    ollama_timeout: float = 120.0  # seconds; small models on a CPU are slow
    # The chatbot can also run its model in the user's browser (WebGPU), with this server only
    # preparing prompts and facts. On by default; set BROWSER_AI_ENABLED=false to turn it off.
    browser_ai_enabled: bool = True

    @field_validator("supabase_url", "ollama_url")
    @classmethod
    def strip_trailing_slash(cls, value: str) -> str:
        return value.strip().rstrip("/")

    @property
    def issuer(self) -> str:
        return f"{self.supabase_url}/auth/v1"

    @property
    def jwks_url(self) -> str:
        return f"{self.issuer}/.well-known/jwks.json"

    @property
    def origins(self) -> list[str]:
        origins = (origin.strip().rstrip("/") for origin in self.allowed_origins.split(","))
        return [origin for origin in origins if origin]

    @property
    def sqlalchemy_url(self) -> URL:
        """The database URL with the psycopg driver, and SSL for any remote host."""
        url = make_url(self.database_url).set(drivername="postgresql+psycopg")
        if url.host not in LOCAL_HOSTS and "sslmode" not in url.query:
            url = url.update_query_dict({"sslmode": "require"})
        return url


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]  # values come from the environment
