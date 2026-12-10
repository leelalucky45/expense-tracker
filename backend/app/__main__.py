"""Production entry point: `python -m app`."""

import os

import uvicorn

if __name__ == "__main__":
    uvicorn.run(
        "app.main:app",
        host="0.0.0.0",  # noqa: S104 - Railway routes traffic to the container
        port=int(os.environ.get("PORT", "8000")),
    )
