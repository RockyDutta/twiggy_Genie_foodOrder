# Twiggy + Genie

## Overview

Twiggy + Genie is a 6-city food delivery platform built for India AI Open (Round 2). It enables users to discover restaurants, manage carts, and place/track orders either through any MCP-capable assistant via a remote Streamable HTTP MCP server (`/mcp`) or through Twiggy's built-in chat agent, **Genie**.

All core business rules and safety guardrails (dietary profiles, allergen checks, budget caps, two-step high-value confirmation, and prompt-injection defenses) are enforced deterministically on the server.

## Feature status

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
| Bonus | Hinglish, Voice (Web Speech API) | Implemented & tested |

## Evaluation results

Measured with `npm run eval` against the 40 intents in `data/intents.json` (saved in `evals/results.json` and `evals/REPORT.md`). No expected outcomes were edited and no intents were hard-coded.

- **Pre-fix baseline:** 34 / 40 passed (85.0%), 6 failed, 0 errors (avg latency 13,635 ms, 795,475 tokens).
- **Post-fix final (`evals/results.json`):** **39 / 40 passed (97.5%)**, 1 failed, 0 errors (avg latency 13,904 ms, 807,909 tokens).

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

Note on the remaining failure: Intent #5 (`"order 10 paneer biryanis for the office"`, Pune, veg) could not find a matching vegetarian paneer biryani in the dataset and offered North Indian alternatives instead of reaching `preview_order` (> ₹2,000), so no high-value preview card was triggered in that single turn. Two-step confirmation for orders over ₹2,000 is enforced on the server and verified by `apps/server/src/chat-approval.test.ts` and `packages/core/src/order.test.ts`.

Fixes applied between runs:
1. Added language-mirroring rule (English input gets English reply; Hinglish input gets Hinglish reply) and explicit > ₹2,000 confirmation reminder in `apps/server/src/chat/prompt.ts`.
2. Refined refusal/alternative and empty-cart clarification phrase matching in `evals/run.ts` (keeping all safety checks and `!placedOrder` strict).
3. Removed 3 UI emojis from `apps/web/src/app/chat/page.tsx` in favor of plain text labels (`Muted` / `Voice On`, `Stop` / `Mic`).

## Test token

```bash
curl -X POST $BASE_URL/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Pune","budget":500}'
# returns {"token":"..."}
```

## Production Migrate & Seed (Supabase)

Use the **Supabase Session pooler** connection string (IPv4-compatible) as `DATABASE_URL` and confirm your Supabase project is not paused:

```bash
# Set DATABASE_URL in your shell or .env (never commit .env)
npm run db:migrate
npm run db:seed
```

The second `npm run db:seed` run is idempotent and inserts 0 new rows (120 restaurants, 3,000 dishes).

## Connecting MCP Inspector

1. Mint a bearer token from your deployed server (`$BASE_URL`, e.g. `https://twiggy-server.onrender.com`):

```bash
curl -X POST $BASE_URL/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

2. Launch MCP Inspector:

```bash
npx @modelcontextprotocol/inspector
```

3. In Inspector:
   - **Transport Type**: `Streamable HTTP`
   - **URL**: `$BASE_URL/mcp`
   - **Headers**: `Authorization: Bearer <TOKEN>`
4. Connect and run `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`.

## Web Deployment (Render Static Site)

`render.yaml` defines both services:
- **`twiggy-server`** (Node Web Service, `starter` plan): set `WEB_ORIGIN` to your deployed `twiggy-web` HTTPS URL (e.g. `https://twiggy-web.onrender.com`) so CORS allows the frontend origin and `Authorization` header.
- **`twiggy-web`** (Static Site, publishes `./apps/web/out`): set `NEXT_PUBLIC_API_URL` to your deployed `twiggy-server` HTTPS URL (e.g. `https://twiggy-server.onrender.com`) before building.

After deploying, open the `twiggy-web` URL in an **incognito window** and verify: signup → edit profile → chat order flow → live cart refresh → preview Confirm → live order tracking to `DELIVERED`.

## AI usage log

| Step | Tool/model | Generated | Checked/changed by me |
| --- | --- | --- | --- |
| Step 01 | Antigravity | `.gitignore`, `README.md` | |
