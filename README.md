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

## AI usage log

| Step | Tool/model | Generated | Checked/changed by me |
| --- | --- | --- | --- |
| Step 01 | Antigravity | `.gitignore`, `README.md` | |
