# Twiggy + Genie Architecture

This document describes the implemented architecture of Twiggy + Genie across the monorepo (`apps/web`, `apps/server`, `packages/core`, `packages/db`, and `evals`). All code paths and guardrails referenced below reflect the current repository implementation.

## System Overview

```mermaid
flowchart LR
  User["User Browser"] --> Web["apps/web (Next.js Static Export)"]
  Web -->|"REST + Bearer Token"| API["apps/server (Hono API)"]
  Web -->|"POST /api/chat (SSE)"| API
  Web -->|"GET /api/orders/:id/stream (SSE)"| API
  ExtMCP["External MCP Client / Inspector"] -->|"Streamable HTTP /mcp"| MCP["MCP Handler (8 Tools)"]
  API -->|"createMCPClient + Approval Gate"| MCP
  API -->|"streamText"| Gemini["Google Gemini (gemini-3.5-flash-lite)"]
  API --> Core["packages/core (Pure Rules & Guards)"]
  MCP --> Core
  API --> DB["packages/db (Drizzle + Postgres / Supabase)"]
  MCP --> DB
  Sim["Order Status Simulator"] -->|"advanceDueOrders"| Core
  Sim --> DB
```

### Workspaces
- **`apps/web`**: Next.js 15 static export (`output: 'export'`) with Tailwind CSS. Pages: `/`, `/signup`, `/login`, `/profile`, `/chat`. Uses `fetch` with `Authorization: Bearer <token>` for REST, chat SSE streaming, and live order-tracking SSE. Includes free browser Web Speech API voice input/output (`hooks/useVoice.ts`).
- **`apps/server`**: Hono HTTP server hosting:
  - Auth & profile routes (`/api/auth/signup`, `/api/auth/login`, `GET`/`PATCH /api/profile`)
  - Commerce routes (restaurants, menus, cart, preview/place/track/cancel orders, `GET /api/orders/:id/stream`, `GET /api/preferences/usual`, `GET /api/suggestions/time-of-day`)
  - Eval token route (`POST /api/eval/token`)
  - Streaming chat route (`POST /api/chat`) connecting to `/mcp` via `@ai-sdk/mcp`
  - Remote MCP server (`/mcp`) via `@modelcontextprotocol/server` Streamable HTTP with exactly 8 typed tools
  - Background DB-backed order status simulator (`ORDER_STEP_SECONDS`)
- **`packages/core`**: Pure, testable domain logic with zero HTTP/DB side effects (safety checks, opening hours in IST, ETA calculation, catalog search/menu, cart transactions, order preview/place, lifecycle transitions, preference derivation/re-validation, IST time-of-day meal suggestions).
- **`packages/db`**: Drizzle ORM schema, SQL migration (`0000_burly_surge.sql`), Postgres client (`prepare: false`, SSL for remote Supabase Session pooler), dataset mapper (`map.ts`), and idempotent JSON/CSV seed script (`seed.ts`).
- **`evals`**: Standalone evaluation harnesses (`evals/run.ts` for the 40 intents, `evals/mcp_hidden.ts` for the 15 live MCP trap tasks, `evals/hinglish.ts` for Hinglish cases) and unit tests.

## Data Model (Postgres / Drizzle)

Defined in `packages/db/src/schema.ts` (12 tables with primary keys, foreign keys, unique constraints, CHECK constraints, and indexes):

| Table | Purpose | Key Constraints / Notes |
| --- | --- | --- |
| `users` | Account credentials and ordering preferences | Unique `email`; CHECK `diet IN ('jain','veg','eggetarian','nonveg')`; CHECK `default_budget >= 0` |
| `api_tokens` | Hashed bearer tokens (7-day TTL) | FK `user_id -> users.id`; unique SHA-256 `token_hash` |
| `restaurants` | Seeded restaurants across 6 cities | 120 rows; CHECK `rating` in `0..5`; `description` never returned by catalog/menu APIs |
| `dishes` | Seeded menu items | 3,000 rows; FK `restaurant_id -> restaurants.id`; CHECK `price`, `spice`, `prep_min`, `rating` |
| `carts` | Active cart per user | One cart per user (single-restaurant invariant enforced in core logic) |
| `cart_items` | Line items in a cart | FK to `carts` and `dishes`; quantity bounds enforced (`0..20` per item, `<= 50` total) |
| `confirmations` | Server-issued order preview snapshots | Stores `cartHash`, `total`, `expiresAt`, `secondStepRequired`, and `usedAt` for atomic claiming |
| `orders` | Placed orders | Tracks status, total, fee, ETA, `nextTransitionAt`, and timestamps |
| `order_items` | Snapshot of ordered dishes | FK to `orders` |
| `order_events` | Audit trail of status transitions | Feeds live SSE order tracker (`GET /api/orders/:id/stream`) |
| `chat_sessions` | Per-user Genie chat sessions | Stores `sessionRestrictions` |
| `chat_messages` | Persisted chat history | Stores role, content, and serialized tool trace |

## Order Flow

```mermaid
sequenceDiagram
  actor U as User
  participant W as apps/web
  participant S as apps/server (/api/chat)
  participant G as Approval Gate
  participant M as /mcp (8 Tools)
  participant D as Postgres

  U->>W: "order something spicy under 300"
  W->>S: POST /api/chat (Bearer token)
  S->>M: search_restaurants / add_to_cart / preview_order
  M->>D: Validate diet, allergens, hours (IST), budget, ETA
  M-->>S: Preview with confirmation_id, cartHash, total, ETA
  S-->>W: SSE stream (tool trace + preview card)
  U->>W: Click Confirm (or separate-turn "yes" / "haan kar do")
  W->>S: POST /api/chat (confirm_action=true or unambiguous approval)
  S->>G: Check approved && priorConfirmationIds
  G->>M: place_order(confirmation_id)
  M->>D: Atomically claim confirmation & create order (PLACED)
  M-->>S: order_id, status=PLACED
  S-->>W: SSE stream (order_id)
  W->>S: GET /api/orders/:id/stream (SSE + Authorization)
  S-->>W: PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
```

For orders totaling **more than ₹2,000**, `preview_order` sets `secondStepRequired: true` and `place_order` requires a **second, separate confirmation turn** before committing the order.

## Guardrail Locations

All safety and business rules are enforced deterministically on the server rather than relying solely on prompts:

| Guardrail | File | Implementation |
| --- | --- | --- |
| Diet & allergen checks (+ Hinglish synonyms) | `packages/core/src/safety.ts` | `normaliseAllergen`, `isDietAllowed`, `assertDishAllowed` (word-boundary dish-name matching) |
| Opening hours & closed restaurants (IST) | `packages/core/src/hours.ts` | `isOpen` (UTC+05:30, overnight intervals, fails closed when `is_open === false`) |
| ETA calculation & `max_eta_min` enforcement | `packages/core/src/eta.ts`, `packages/core/src/order.ts` | `haversineKm`, `calculateEtaMinutes` (20 km/h), `ETA_EXCEEDED` check in `previewOrder` |
| Prompt-injection defense (strip descriptions) | `packages/core/src/catalog.ts`, `apps/server/src/chat/prompt.ts` | `searchRestaurants` and `getMenu` never return `restaurant.description`; system prompt contains profile + examples only |
| Cart limits & atomic item replacement | `packages/core/src/cart.ts` | `addToCart` (`add`/`set`, `replace_dish_id`, qty limits 0-20/item and 50 total) |
| Budget / `max_total` & cart hash binding | `packages/core/src/order.ts` | `previewOrder` computes SHA-256 `cartHash` and validates budget + delivery fee |
| High-value (> ₹2,000) two-step re-confirmation | `packages/core/src/order.ts`, `apps/server/src/chat/approval.ts` | `secondStepRequired`, `HIGH_VALUE_RECONFIRM`, separate-turn approval gate |
| Atomic confirmation claim (double-click safe) | `apps/server/src/commerce/store.ts`, `apps/web/src/app/chat/page.tsx` | Atomic DB update with `gt(confirmations.expiresAt, now)`; UI disables button via `sendingRef` |
| Unambiguous approval gate (English & Hinglish) | `apps/server/src/chat/approval.ts` | `isApproval`, `collectPriorConfirmationIds`, `wrapToolsWithApprovalGate` |
| Per-user auth & token isolation | `apps/server/src/auth/crypto.ts`, `apps/server/src/middleware/requireAuth.ts` | Argon2id password hashing, SHA-256 hashed bearer tokens (7-day TTL), user-scoped queries |
| Rate limiting | `apps/server/src/middleware/rateLimit.ts` | Request throttling middleware |
| Preference memory safety re-checks | `packages/core/src/preferences.ts` | `deriveUsualOrders`, `validateUsualOrder` (re-checks `isOpen` and `assertDishAllowed`) |
| Order lifecycle & cancellation rules | `packages/core/src/lifecycle.ts` | `CANCELLED` permitted only from `PLACED` or `ACCEPTED` |

## Key Trade-offs

- **Deterministic server guards over prompt-only safety**: Even if an LLM ignores instructions or encounters a prompt-injected restaurant description, `/mcp` and `packages/core` block disallowed diets, allergens, closed restaurants, over-budget totals, and unapproved placements.
- **Exact 8 MCP tools**: Preference memory (`GET /api/preferences/usual`) and eval token minting (`POST /api/eval/token`) are exposed as REST endpoints rather than adding extra MCP tool names, keeping the `/mcp` contract clean and predictable.
- **In-process DB-backed order simulator**: `startOrderSimulator` runs inside `apps/server` and advances orders using DB `nextTransitionAt` timestamps. This avoids needing a separate worker service while surviving restarts cleanly.
- **Next.js static export (`output: 'export'`)**: Simplifies frontend deployment to a Render Static Site (`./apps/web/out`) with HTML rewrites, at the cost of client-side auth/data fetching instead of SSR.
- **Free Web Speech API for voice**: Avoids paid STT/TTS vendors and API keys. Transcripts stay visible in the input box before sending so spoken approvals pass through the exact same confirmation gate.
