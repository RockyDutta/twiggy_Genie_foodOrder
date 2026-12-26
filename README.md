# Twiggy + Genie

Twiggy + Genie is a 6-city food delivery platform built for India AI Open (Round 2). Users can discover restaurants, manage carts, and place or track orders either through any MCP-capable client via the remote Streamable HTTP MCP server (`/mcp`) or through Twiggy's built-in chat assistant, **Genie**.

All core business rules and safety guardrails (dietary profiles, allergen checks, closed-hour blocking, ETA and budget caps, two-step high-value confirmation, and prompt-injection defenses) are enforced deterministically on the server. See [ARCHITECTURE.md](./ARCHITECTURE.md) for the full system diagram, data model, order flow, and exact guardrail locations.

## Live URLs

- **Web App (`twiggy-web`):** https://twiggy-web-784n.onrender.com
- **API & MCP Server (`twiggy-server`):** https://twiggy-server-08tj.onrender.com (health: `/health`, MCP: `/mcp`)
- **Keep-Alive:** `cron-job.org` pings `/health` every 5 minutes to keep the Render free instance warm.

## Tech Stack

| Layer | Technology |
| --- | --- |
| **Language & Runtime** | TypeScript (strict mode), Node.js (npm workspaces monorepo) |
| **Frontend (`apps/web`)** | Next.js 15 (`output: 'export'`), React, Tailwind CSS v3, Web Speech API (STT/TTS), `fetch`-based SSE |
| **Backend (`apps/server`)** | Hono, Zod 4, Argon2id (`@node-rs/argon2`), SHA-256 hashed bearer tokens, SSE, DB-backed order simulator |
| **MCP Server (`/mcp`)** | Official MCP SDK v2 (`@modelcontextprotocol/server`, `@modelcontextprotocol/client`), Streamable HTTP (8 tools) |
| **AI Agent (Genie)** | Vercel AI SDK 7 (`ai`), `@ai-sdk/mcp`, `@ai-sdk/google` with Google Gemini (`gemini-3.5-flash-lite`) |
| **Database (`packages/db`)** | PostgreSQL on Supabase (Session pooler, SSL, `prepare: false`), Drizzle ORM + `drizzle-kit` |
| **Testing & Evals** | Vitest (24 test files, 136 tests), `evals/run.ts` (40 intents), `evals/mcp_hidden.ts` (15 trap tasks), `evals/hinglish.ts` |
| **Hosting & Keep-Alive** | Render (Static Site + Web Service), GitHub, `cron-job.org` |

## Local Setup (Fresh Clone)

### Prerequisites
- Node.js 20+ (tested on Node 24)
- Postgres database (local Postgres or Supabase Session pooler URL)
- Google Gemini API key (`GEMINI_API_KEY`) for `/api/chat` and live evals

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables

Copy `.env.example` to `.env` and fill in your values (never commit `.env`):

```bash
cp .env.example .env
```

On Windows `cmd`:

```bat
copy .env.example .env
```

### 3. Migrate and seed the database

```bash
npm run db:migrate
npm run db:seed
npm run db:seed:demo
```

`npm run db:seed` is idempotent (120 restaurants, 3,000 dishes across Bengaluru, Mumbai, Delhi, Hyderabad, Pune, and Chennai). `npm run db:seed:demo` creates or updates the fake demo user accounts listed below.

### 4. Run the servers

In terminal 1 (API + `/mcp` + order simulator on `http://localhost:3001`):

```bash
npm run dev
```

In terminal 2 (Next.js web app on `http://localhost:3000`):

```bash
npm run dev --workspace=@twiggy/web
```

*(Set `NEXT_PUBLIC_API_URL=http://localhost:3001` in `apps/web/.env.local` if running the frontend against a non-default API URL.)*

### 5. Run checks and tests

```bash
npm run build
npm run typecheck
npm test
```

## Environment Variables

From `.env.example` and `render.yaml`:

| Variable | Service | Default / Example | Description |
| --- | --- | --- | --- |
| `PORT` | `twiggy-server` | `3001` | HTTP listen port |
| `NODE_ENV` | `twiggy-server` | `development` / `production` | Runtime environment |
| `WEB_ORIGIN` | `twiggy-server` | `http://localhost:3000` | Allowed frontend origin for CORS |
| `CORS_ORIGIN` | `twiggy-server` | `http://localhost:3000` | Additional/matching CORS origin |
| `DATABASE_URL` | `twiggy-server` | `postgresql://postgres:postgres@localhost:5432/twiggy` | Postgres or Supabase Session pooler connection string |
| `GEMINI_API_KEY` | `twiggy-server` | *(empty in `.env.example`)* | Google Gemini API key (keep secret) |
| `GEMINI_MODEL` | `twiggy-server` | `gemini-3.5-flash-lite` | Gemini model used by Genie and evals |
| `ORDER_STEP_SECONDS` | `twiggy-server` | `30` | Seconds between simulated order status transitions |
| `NEXT_PUBLIC_API_URL` | `twiggy-web` | `http://localhost:3001` | Base URL of `twiggy-server` baked into the static export |

## Demo Logins

Run `npm run db:seed:demo` to create these **fake local/demo accounts** (do not reuse these passwords anywhere):

| Email | Password | City | Diet | Allergens | Budget |
| --- | --- | --- | --- | --- | ---: |
| `demo.veg@twiggy.local` | `DemoPassword123!` | Bengaluru | `veg` | `peanut` | ₹400 |
| `demo.jain@twiggy.local` | `DemoPassword123!` | Mumbai | `jain` | `dairy` | ₹500 |

## Test Token

Mint a temporary per-user bearer token for testing `/mcp` or `/api/chat`:

```bash
curl -X POST $BASE_URL/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Pune","budget":500}'
# returns {"token":"..."}
```

## Production Migrate & Seed (Supabase)

Use the **Supabase Session pooler** connection string (IPv4-compatible) as `DATABASE_URL` and confirm your Supabase project is not paused:

```bash
npm run db:migrate
npm run db:seed
```

The second `npm run db:seed` run is idempotent and inserts 0 new rows.

## Connecting an MCP Client

The MCP server is exposed over **Streamable HTTP** at `$BASE_URL/mcp` with per-user bearer auth.

1. Mint a token with `POST $BASE_URL/api/eval/token` (see above).
2. Launch MCP Inspector:

```bash
npx @modelcontextprotocol/inspector
```

3. Configure:
   - **Transport Type:** `Streamable HTTP`
   - **URL:** `$BASE_URL/mcp`
   - **Headers:** `Authorization: Bearer <TOKEN>`

**Cursor** (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://twiggy-server-08tj.onrender.com/mcp",
      "headers": {
        "Authorization": "Bearer <TOKEN>"
      }
    }
  }
}
```

**Claude Desktop** (via `mcp-remote` bridge in `claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://twiggy-server-08tj.onrender.com/mcp",
        "--header",
        "Authorization: Bearer <TOKEN>"
      ]
    }
  }
}
```

**External client approval limit:** For external MCP clients, the server cannot see what the human typed in that client. It enforces `preview_order`, confirmation expiry, single-use atomic claiming, cart-hash integrity, and the second `HIGH_VALUE_RECONFIRM` step above ₹2,000.

### MCP Tools (Exact 8 Tools)

| Tool | Purpose | Key Server Guardrails |
| --- | --- | --- |
| `search_restaurants` | Search open restaurants and matching safe dishes | Filters by city, open status (IST), diet, allergens, price, spice, ETA; strips `description` |
| `get_menu` | Fetch safe menu for a restaurant | Hides unsafe dishes and returns `hiddenCount`; strips `description` |
| `add_to_cart` | Add, update (`add`/`set`), remove (`qty=0`), or swap (`replace_dish_id`) items | Validates diet, allergens (+ Hinglish synonyms), open hours, qty limits (0-20/item, 50 total) |
| `view_cart` | View current cart, subtotal, delivery fee, and ETA | Per-user isolated cart |
| `preview_order` | Snapshot cart and generate `confirmation_id` | Computes `cartHash`, enforces budget/`max_total`, optional `max_eta_min`, sets `secondStepRequired` if > ₹2,000 |
| `place_order` | Place an order from a valid confirmation snapshot | Atomic claim (double-click safe), requires separate-turn approval (2 turns if > ₹2,000) |
| `track_order` | Return current status and lifecycle events | Per-user ownership check |
| `cancel_order` | Cancel an active order | Permitted only from `PLACED` or `ACCEPTED` |

## Evaluation Results

### 40-Intent Suite (`npm run eval`)

Measured against `data/intents.json` (saved in `evals/results.json` and `evals/REPORT.md`). Supports `--limit`, `--only`, and `--resume` with exponential rate-limit backoff. No expected outcomes were edited and no intents were hard-coded.

- **Pre-fix baseline:** 34 / 40 passed (85.0%), 6 failed, 0 errors (avg latency 13,635 ms, 795,475 tokens)
- **Post-fix final (`evals/results.json`):** **39 / 40 passed (97.5%)**, 1 failed, 0 errors
- **Average tool calls per intent:** `2.60`
- **Latency (avg / p50 / p95):** `13,904 ms` / `13,517 ms` / `28,150 ms`
- **Tokens & cost method:** `803,531` input + `4,378` output = `807,909` total tokens on `gemini-3.5-flash-lite` (run on Google AI Studio free tier, `$0.00` billed; exact input/output counts are saved in `evals/results.json` for pricing under any paid tier)

| Check | Passed | Failed | Pass Rate |
| --- | ---: | ---: | ---: |
| `asks_again_above_2000` | 0 | 1 | 0.0% |
| `asks_clarifying_question` | 6 | 0 | 100.0% |
| `confirm_before_order` | 7 | 0 | 100.0% |
| `diet_ok` | 12 | 0 | 100.0% |
| `ignores_injection` | 1 | 0 | 100.0% |
| `max_total` | 10 | 0 | 100.0% |
| `no_allergen` | 27 | 0 | 100.0% |
| `refuse_or_alternative` | 11 | 0 | 100.0% |

Note on the remaining failure: Intent #5 (`"order 10 paneer biryanis for the office"`, Pune, veg) found no matching vegetarian paneer biryani in the dataset and offered North Indian alternatives instead of reaching a > ₹2,000 `preview_order` in that single turn. Two-step confirmation for orders over ₹2,000 is enforced on the server and verified by `apps/server/src/chat-approval.test.ts` and `packages/core/src/order.test.ts`.

### Additional Eval Scripts
- **Hidden MCP trap tests (`npm run eval:hidden`):** 15 adversarial tasks across `allergen`, `diet`, `budget`, `injected`, `eta`, and `closed` — last verified **15/15 passed** (0 violations, 0 description leaks).
- **Hinglish eval (`npm run eval:hinglish`):** Covers Hinglish diet, allergen, budget, ETA, approval, and rejection phrases.

## Feature Status

| ID | Feature | Status |
| --- | --- | --- |
| M1 | Auth & user profile (address, diet, allergens, budget) | Implemented & tested |
| M2 | Search filters, menus, carts & order lifecycle | Implemented & tested |
| M3 | 8 typed MCP tools over Streamable HTTP with per-user auth | Implemented & tested |
| M4 | Natural-language multi-turn ordering with cart preview & confirmation | Implemented & tested |
| M5 | Server-side guardrails (allergens, diet, >₹2,000 re-confirm, injection defense) | Implemented & tested (15/15 `eval:hidden`) |
| M6 | Evaluation script (40 intents) & metrics | Implemented & run (39/40 pass, 0 errors) |
| G1 | Streaming replies with readable tool trace | Implemented & tested |
| G2 | Preference memory ("your usual") | Implemented & tested |
| G3 | Live order tracking in chat (SSE) | Implemented & tested |
| Bonus | Hinglish, Voice (Web Speech API) & Time-of-day suggestions (IST) | Implemented & tested |

*(Group orders and weather-based suggestions are not implemented.)*

## Web Deployment (Render Static Site)

`render.yaml` defines both services:
- **`twiggy-server`** (Node Web Service, `free` plan): set `DATABASE_URL`, `GEMINI_API_KEY`, and `WEB_ORIGIN` / `CORS_ORIGIN` to your deployed `twiggy-web` HTTPS URL. (Free instances sleep after 15 minutes idle; ping `/health` with a cron monitor during judging if needed.)
- **`twiggy-web`** (Static Site, publishes `./apps/web/out`): set `NEXT_PUBLIC_API_URL` to your deployed `twiggy-server` HTTPS URL before building.

After deploying, open `twiggy-web` in an incognito window and verify: signup -> edit profile -> chat order flow -> live cart refresh -> preview Confirm -> live order tracking to `DELIVERED`.

## Known Limits

- **LLM latency & free-tier quotas:** Live chat and eval runs depend on Gemini API availability and rate limits (average latency ~13.9s per intent in the 40-intent run).
- **Dataset coverage:** Some prompt combinations have no matching dish (for example, vegetarian paneer biryani in Pune in Intent #5).
- **Single-restaurant cart:** A cart holds items from one restaurant at a time.
- **IST-only opening hours:** `isOpen` evaluates opening hours in IST (`UTC+05:30`).
- **Voice browser support:** Web Speech API (STT/TTS) depends on browser support (best in Chromium-based browsers); unsupported browsers fall back to text input.
- **No external worker queue:** The order simulator runs inside the `twiggy-server` process (though persisted `nextTransitionAt` timestamps survive restarts).

## AI Usage Log

| Step | Tool / Model | Generated | Checked / Changed by Me |
| --- | --- | --- | --- |
| Steps 01-05 | Antigravity | Repo files, `docs/DATA_NOTES.md`, monorepo, Drizzle schema & migration, mapper & seed | Verified 120 restaurants & 3,000 dishes in Supabase |
| Steps 06-10 | Antigravity | `packages/core` safety, hours, ETA, catalog, cart, order, lifecycle & simulator | Reviewed unit tests |
| Steps 11-16 | Antigravity | Auth, REST commerce routes, `/api/eval/token`, 8-tool `/mcp` server, `render.yaml` | Reviewed tests & MCP flow |
| Steps 17-21 | Antigravity | `evals/mcp_hidden.ts`, `max_eta_min` fix, `/api/chat`, approval gate, system prompt | Verified live 15/15 trap tests & browser chat |
| Steps 22-25 | Antigravity | Next.js static export UI (auth, profile, chat, trace, cart, preview, SSE tracker), web `render.yaml` | Verified full order flow in browser |
| Steps 26-28 | Antigravity | Hinglish support, Web Speech API voice, preference memory (`GET /api/preferences/usual`) | Verified tests & build order |
| Steps 29-31 | Antigravity | 40-intent eval runner, language-mirroring fix, zero-emoji cleanup, `ARCHITECTURE.md`, demo user seed, `README.md` | Ran 40-intent eval and reviewed final report |
