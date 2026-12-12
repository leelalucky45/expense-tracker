# Expense Tracker

Track spending in rupees, month by month: add, edit, delete, search and filter expenses, compare
with the previous month, see spending by category, and export a month as CSV.

| Folder | Contents |
| --- | --- |
| `frontend/` | React, TypeScript, Vite, Tailwind CSS, TanStack Query, Recharts. Deploys to Vercel. |
| `backend/` | Python 3.12, FastAPI, Pydantic, SQLAlchemy, and tests. Deploys to Railway. |
| `supabase/migrations/` | SQL for the Supabase Postgres database. |

The browser uses Supabase only to log in. It sends the access token to FastAPI, which verifies the
token against Supabase's public keys and filters every query by the user ID inside it. Row Level
Security is on with no policies, so Supabase's public Data API cannot read the table.

## Local setup

You need Python 3.12, Node 22.12 or later, and Docker. On Ubuntu and Debian, including Codespaces,
also run `sudo apt install python3.12-venv`.

### 1. Supabase

From the repository root:

```sh
npx supabase start
```

This runs Postgres and Auth in Docker, applies the migration, and prints a publishable key. Local
sign-ups need no email confirmation.

### 2. Backend

```sh
cd backend
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env
```

Set these in `backend/.env`:

```sh
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
SUPABASE_URL=http://127.0.0.1:54321
ALLOWED_ORIGINS=
```

Then run `uvicorn app.main:app --reload`. API docs are at <http://localhost:8000/docs>.

### 3. Frontend

```sh
cd frontend
npm ci
cp .env.example .env
```

In `frontend/.env`, set `SUPABASE_URL=http://127.0.0.1:54321` and
`SUPABASE_PUBLISHABLE_KEY` to the key from step 1. Then run `npm run dev` and open
<http://localhost:5173>.

To stop Supabase, run `npx supabase stop`.

### 4. Local AI (optional)

AI features use a model that runs on your machine with [Ollama](https://ollama.com), so expense
data never leaves it. They are off unless `AI_ENABLED=true`, and the app works the same without
them. Leave the AI variables unset on Railway.

1. Install Ollama from <https://ollama.com/download>. On Linux without a GPU, only `bin/ollama` and
   the CPU libraries in `lib/ollama` are needed; the `cuda_*` folders are over 2 GB.
2. Start it with `ollama serve`. It listens on `127.0.0.1:11434` and has no password, so never
   make that port public, for example in Codespaces port forwarding.
3. Download the model: `ollama pull qwen3:1.7b` (1.4 GB, about 2 GB of RAM). `granite4:3b`
   (2.1 GB) is slower but more accurate; set `OLLAMA_MODEL` to use it.
4. In `backend/.env`, set `AI_ENABLED=true`, then restart the backend. An **Ask AI** button
   appears at the bottom right of the dashboard. `GET /api/v1/ai/status` reports whether the
   model is ready.

The chatbot (`POST /api/v1/ai/chat`) works in three steps. The model turns the question into a
small JSON plan (period, category, search word). Python checks it and computes the totals with
SQL, filtered by the logged-in user. The model then writes the answer from those facts, streamed
as NDJSON. The model never does arithmetic, sees SQL, or sees other users' data. Chat history
stays in the browser and is never stored. On 2 CPU cores, an answer takes about 15 seconds.

**On the live site**, where the server has no model, the chatbot can run in the user's browser
with [WebLLM](https://github.com/mlc-ai/web-llm) and WebGPU (Chrome or Edge 113+, Safari 26,
Firefox 141+ on Windows). The "Ask AI" button appears only on browsers that support it. The first
time, the user clicks to download Qwen3 1.7B (984 MB, from Hugging Face, then cached by the
browser); it needs about 2 GB of graphics memory. The backend still builds the prompts, checks
the plan and computes the facts for the logged-in user (`/ai/prepare-plan`,
`/ai/prepare-answer`); only the model runs on the device. Set `BROWSER_AI_ENABLED=false` on
Railway to turn it off.

**Category suggestions** appear on the Add expense form after typing a description. The
category used most for the same description, or the same first word, comes from the user's own
history with plain SQL; this works even with AI off, including on Railway. With AI on, new
descriptions go to the model with five of the user's recent expenses as examples. On the
62-item eval set in `backend/tests/data/categorize_eval.json`, that scores about 92% with
`qwen3:1.7b`. A suggestion only fills an empty category, and never overrides the user's choice.

The usual `pytest` run uses a fake Ollama. To also test the real model, run
`RUN_OLLAMA_TESTS=1 pytest -m ollama`.

## Checks

The backend tests use a disposable Postgres and never touch the database in `.env`.

```sh
cd backend
docker compose -f docker-compose.test.yml up -d --wait
pytest
ruff check . && ruff format --check . && mypy
docker compose -f docker-compose.test.yml down
```

```sh
cd frontend
npm test
npm run lint
npm run build
```

## Deployment: what you must do manually

Nothing has been deployed. Push this repository to GitHub, then work through these in order.

### 1. Supabase

1. Create a project and save the database password.
2. Open **SQL Editor** and run the file in `supabase/migrations/`. Or run `npx supabase link`, then
   `npx supabase db push`. Use one method, not both.
3. Open the **JWT signing keys** page in the project settings. The current key must be asymmetric
   (ECC or RSA). If the project still uses the legacy JWT secret, choose **Migrate JWT secret**, then
   **Rotate keys**. The API rejects tokens signed with the legacy secret.
4. In the Auth settings, check that email sign-in is on and set the minimum password length to 8.
5. For real users, set up custom SMTP. Supabase's built-in email service is only for testing.
6. Copy the project URL, the publishable key, and the **Session pooler** connection string (port
   5432, under **Connect**).

### 2. Railway

1. Create a service from the GitHub repository and set **Root Directory** to `/backend`.
2. Set the **config file path** to `/backend/railway.json`. Railway does not look for it in the root
   directory. It sets the start command and the `/health` check.
3. Add the variables:

   | Variable | Value |
   | --- | --- |
   | `DATABASE_URL` | Session pooler string. URL-encode special characters in the password. |
   | `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
   | `ALLOWED_ORIGINS` | Your Vercel URL. Add it after step 3. |

4. Generate a public domain and check that `https://<domain>/health` returns `{"status":"ok"}`.

Railway provides `PORT`. The backend requires SSL for any remote database and opens at most five
connections.

### 3. Vercel

1. Import the repository and set **Root Directory** to `frontend`.
2. Add the variables, then deploy. Redeploy after changing one, because they are set at build time.

   | Variable | Value |
   | --- | --- |
   | `API_URL` | Railway URL, with `https://` |
   | `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
   | `SUPABASE_PUBLISHABLE_KEY` | Publishable key. Never the secret or `service_role` key. |

### 4. Connect them

1. In Railway, set `ALLOWED_ORIGINS` to the Vercel URL. Separate several with commas. Vercel preview
   URLs are blocked unless you list them.
2. In Supabase, under Auth **URL Configuration**, set the **Site URL** to the Vercel URL and add it
   to the redirect URLs, so confirmation emails link to the right place.
3. Sign up on the live site, then add, edit, export and delete an expense.

## API

Every `/api/v1` route needs `Authorization: Bearer <access token>`.

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/health` | Public. Does not check the database. |
| GET | `/api/v1/expenses` | `month`, `category`, `search`, `page`, `page_size` (up to 100) |
| POST | `/api/v1/expenses` | `expense_date` defaults to today in the `X-Time-Zone` header's zone, or Asia/Kolkata |
| PATCH | `/api/v1/expenses/{id}` | Changes only the fields sent |
| DELETE | `/api/v1/expenses/{id}` | Returns 204 |
| GET | `/api/v1/summary?month=YYYY-MM` | Total, totals by category, previous month's total |
| GET | `/api/v1/ai/status` | Whether AI is on and the model is ready |
| POST | `/api/v1/ai/categorize` | `{"description"}` → `{"category", "source"}`; works with AI off (history only) |
| POST | `/api/v1/ai/prepare-plan` | Browser mode: the planner prompt for the browser's model |
| POST | `/api/v1/ai/prepare-answer` | Browser mode: checks the browser's plan, returns the answer prompt with this user's facts |
| POST | `/api/v1/ai/chat` | `{"message", "history"}`. Streams NDJSON; 503 when AI is off |

Amounts are decimal strings such as `"1250.00"`. Errors are 401 for an invalid token, 404 for a
missing expense or another user's, 422 for invalid input, and 503 if Supabase's keys can't be
fetched.
