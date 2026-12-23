# Twiggy + Genie

## Overview

Twiggy + Genie is a 6-city food delivery platform built for India AI Open (Round 2). It enables users to discover restaurants, manage carts, and place/track orders either through any MCP-capable assistant via a remote Streamable HTTP MCP server (`/mcp`) or through Twiggy's built-in chat agent, **Genie**.

All core business rules and safety guardrails (dietary profiles, allergen checks, budget caps, two-step high-value confirmation, and prompt-injection defenses) are enforced deterministically on the server.

## Feature status

| ID | Feature | Status |
| --- | --- | --- |
| M1 | Auth & user profile (address, diet, allergens, budget) | Not started |
| M2 | Search filters, menus, carts & order lifecycle | Not started |
| M3 | 8 typed MCP tools over Streamable HTTP with per-user auth | Not started |
| M4 | Natural-language multi-turn ordering with cart preview & confirmation | Not started |
| M5 | Server-side guardrails (allergens, diet, >₹2,000 re-confirm, injection defense) | Not started |
| M6 | Evaluation script (25+ intents) & metrics | Not started |
| G1 | Streaming replies with readable tool trace | Not started |
| G2 | Preference memory ("your usual") | Not started |
| G3 | Live order tracking in chat (SSE / WebSocket) | Not started |
| Bonus | Voice, Hinglish, group orders, time/weather suggestions | Not started |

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
