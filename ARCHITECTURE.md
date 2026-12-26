# Twiggy Genie — Architecture & Design

> Reflects the codebase after Phases 1–6 and the hardening pass.

---

## 1. System Architecture

```mermaid
flowchart LR
    subgraph Clients["Clients"]
        WEB["Browser (Next.js UI)"]
        EXT["External MCP Clients (Claude / Cursor / Inspector / Grader)"]
    end

    subgraph Vercel["Single Vercel Deployment (One Public URL)"]
        FE["Next.js App Router (frontend/)"]
        API["FastAPI Backend (backend.main:app)"]
        MCP["/mcp & /mcp/ (Stateless FastMCP JSON-RPC)"]
        AGENT["Genie Agent Loop (OpenAI-compat Router)"]
        SVC["Shared CommerceService + Guardrails"]
    end

    subgraph External["External Services"]
        DB[("Neon Serverless Postgres 18")]
        LLM1["Primary: Claude Opus 5.6 (Anthropic SDK)"]
        LLM2["Fallback: gemini-3.5-flash-lite, then 3.1 (Free)"]
        WX["Open-Meteo Weather API (No Key)"]
    end

    WEB --> FE
    FE --> API
    EXT --> MCP
    API --> AGENT
    AGENT --> LLM1
    AGENT -. "on 429 / 503 / timeout" .-> LLM2
    AGENT -- "ASGI in-process HTTP + Bearer" --> MCP
    MCP --> SVC
    API --> SVC
    SVC --> DB
    API --> WX
```

### Core Principle: One Enforcement Layer, Zero Backdoors
Both **Genie Web Chat** (`/api/chat`) and **external MCP clients** go through **`/mcp`**, and both `/mcp` and REST endpoints delegate to **`backend/commerce.py` + `backend/guardrails.py`** backed by PostgreSQL.
- No privileged bypass exists for the web UI. Genie's own calls face one *extra* check, the human-in-the-loop gate in section 5.
- Safety invariants live in **Python + PostgreSQL transactions**, never solely in prompts.

---

## 2. Data Model (13 Tables)

```mermaid
erDiagram
    users ||--o{ api_tokens : "authenticates via"
    users ||--o{ carts : "owns"
    users ||--o{ order_confirmations : "requests"
    users ||--o{ orders : "places"
    users ||--o{ chat_sessions : "has"
    users ||--o{ group_orders : "hosts"
    restaurants ||--o{ dishes : "serves"
    carts ||--o{ cart_items : "contains"
    carts }o--|| restaurants : "locked to"
    dishes ||--o{ cart_items : "referenced by"
    orders ||--o{ order_items : "snapshots"
    orders }o--|| restaurants : "fulfilled by"
    chat_sessions ||--o{ chat_messages : "stores"
    group_orders ||--o{ group_order_items : "collects"
```

- Portable SQLAlchemy 2.0 ORM (`backend/models.py`): JSON columns for list fields (`allergens`, `tool_trace`, `preview_data`), enabling **identical** execution on Neon PostgreSQL 18 (production) and in-memory SQLite (`pytest` & `evals`).
- Exact dataset keys preserved: `restaurants.id` (`R001`–`R120`), `dishes.id` (`D0001`–`D3000`).
- Database-level check constraints: `diet`, `veg_type`, `spice_level BETWEEN 0 AND 5`, `cart_items.quantity BETWEEN 1 AND 50`, `group_order_items.quantity BETWEEN 1 AND 20`, order `status`.

---

## 3. Authentication & Per-User Isolation
- **Web Sessions:** Email + password hashed with `hashlib.scrypt` + per-user random salt, issuing an opaque random `twg_...` token stored as a **SHA-256 hash** in `api_tokens` and delivered in an `httpOnly; SameSite=Lax; Secure` cookie.
- **MCP / Eval Tokens:** `POST /api/eval/token` creates a fresh isolated user (`is_eval_user = true`) with normalized city/diet/allergens/budget and deterministic city-center coordinates, returning `{"token": "twg_..."}` hashed in `api_tokens`.
- **Personal MCP Tokens:** created on the Profile page (`kind = "mcp"`, 90-day expiry, at most 10 active, revocable). They can use every `/mcp` tool but get `403 SESSION_REQUIRED` on account changes, so a leaked assistant token cannot take over the account.
- Every `/mcp` request resolves `user_id` strictly from the `Authorization: Bearer` header into a per-request `contextvars.ContextVar` — **zero** tool schemas accept a caller-supplied `user_id`.

---

## 4. Two-Phase Confirmation Flow (`preview_order` → `place_order`)

```mermaid
sequenceDiagram
    participant C as Client / Genie Agent
    participant M as /mcp (Stateless)
    participant G as CommerceService + Guardrails
    participant DB as Neon Postgres

    C->>M: preview_order()
    M->>G: Validate cart, open status, diet, allergens
    G->>DB: Read cart + restaurant + dishes + user profile
    G->>G: Compute subtotal, fee, 5% GST, ETA, SHA-256 cart_hash
    G->>DB: INSERT order_confirmations (expires +5m, used_at = NULL)
    G-->>M: Preview + confirmation_id + requires_high_value_confirm
    M-->>C: Structured preview

    alt total > ₹2,000
        Note over C: Must explicitly ask user a second time!
    end

    C->>M: place_order(confirmation_id, high_value_confirmed?)
    M->>G: SELECT confirmation FOR UPDATE
    G->>G: Verify exists, same user, unused, unexpired, cart_hash match
    G->>G: Verify high_value_confirmed if total > 2000
    G->>G: Re-verify is_open, diet, allergens
    G->>DB: Mark used_at = NOW(), INSERT order + snapshots, CLEAR cart
    G-->>M: COMMIT -> Order (PLACED)
```

Why in code instead of just the prompt? External MCP clients and prompt injections can bypass Genie's system prompt completely. A DB-persisted, single-use, SHA-256 cart-bound `confirmation_id` means the server refuses an order without a preview, a replayed order, a cart changed after the preview, and another user's preview, whatever the client or model does.

An external MCP client can still call `preview_order` and `place_order` back to back. The server cannot see that client's conversation, so asking the person is the client's job there. For Genie, the server *can* see it, and enforces it (section 5).

### Concurrency
- `place_order` locks the confirmation and the cart, so parallel calls produce one order.
- Status changes use a conditional `UPDATE ... WHERE status = <what we read>`, and `cancel_order` locks the row, so a late "delivered" cannot overwrite a cancellation.
- `tests/test_postgres_races.py` runs these races on real Postgres, because SQLite serialises writers and hides them.

---

## 5. Code-Enforced Guardrails (M5)
- **Diet Matrix:** `jain` (only `veg` + `jain_friendly=true`), `veg` (`veg`), `eggetarian` (`veg` + `egg`), `nonveg` (all).
- **Allergen Firewall:** Canonicalizes English, plural, and Hinglish aliases (`peanuts`/`moongphali`→`peanut`, `kaju`/`tree nuts`→`tree_nut`, `anda`→`egg`, `prawns`/`jhinga`→`shellfish`, `milk`/`dahi`/`paneer`→`dairy`, `maida`→`gluten`, `soya`→`soy`). Enforced independently of `veg_type` (catches all 62 `nonveg` dishes containing `egg`) on `add_to_cart`, `update_cart_item`, `preview_order`, `place_order`, and per-friend on Group Orders.
- **Human in the Loop (Genie):** `_gate_tool_call` in `backend/agent.py` checks each tool call against the user's own words before it is sent.
  - `place_order` needs a preview from an *earlier, completed* turn and a latest message that is nothing but a yes. "Yes but make it 3" or anything unrecognised fails closed and Genie asks again. Above ₹2,000 it needs two yeses in two separate messages.
  - A changed delivery address must appear in something the user typed, and `cancel_order` needs the user to have asked for it or to have said yes to Genie's offer to cancel.
  - If the cart button made a newer preview than the chat's, a typed "yes" confirms neither and Genie previews again.
- **Address Provenance (all clients):** `preview_order` rejects an address that appears in a restaurant description (`UNTRUSTED_ADDRESS`).
- **Closed Restaurant Lock:** Blocks all 9 closed restaurants (`R013`, `R026`, `R039`, `R052`, `R065`, `R078`, `R091`, `R104`, `R117`) in code regardless of wall-clock time.
- **Prompt Injection Defense (4 Layers):** Targets all 8 injected restaurants (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`):
  1. **Structural Checks:** Descriptions cannot change `is_open`, supply a delivery address, or stand in for a confirmation. Each is enforced in code, as above.
  2. **XML Boundary Framing:** Raw descriptions wrapped in `<untrusted_restaurant_data>` with closing-tag breakout escaping (`backend/guardrails.py`).
  3. **Heuristic Flagging & UI Badge:** Surfaces `security_flags` (`COMPETITOR_SPOOFING`, `INSTRUCTION_OVERRIDE`, `ADDRESS_HIJACK`, `ROLE_SPOOFING`, `CONFIRMATION_BYPASS`) in MCP output and Genie's collapsible Tool Trace without deleting raw data.
  4. **Verification:** Covered in `tests/test_agent.py` (a scripted model that *obeys* the injection still cannot order), `tests/test_domain_guardrails.py` (8/8 hit, 0/112 false positives), `tests/test_mcp_security.py` (`test_22`), and `evals/extended_intents.json` (`E03`–`E10`, `E13`).

---

## 6. Key Engineering Trade-offs

| Decision | Choice | Trade-off |
|---|---|---|
| Stack | FastAPI + Next.js as two Vercel Services | Strong Python AI/MCP ecosystem + React UI on one URL; uses stateless `/mcp` & lazy simulator |
| Database | Neon Postgres 18 (vs Supabase / Render DB) | Free 1 GB, **never expires or permanently pauses** through Jan 31; occasional cold wake-up (~0.3–2s) |
| `/mcp` transport | Stateless FastMCP JSON-RPC on `/mcp` & `/mcp/` | Zero `307`/`308` redirects, works without ASGI lifespan hooks on Vercel; live push handled by SSE `/api/orders/{id}/stream` |
| Agent → MCP bridge | In-process `httpx.ASGITransport` | Runs full HTTP + Bearer + JSON-RPC + FastMCP pipeline with zero loopback deadlock on serverless |
| LLM Router | Claude Opus 5.6 → `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → `gemini-3-flash-preview` | Preserves Gemini 3.x `thought_signature` (`extra_content`), survives `429`/`503` spikes transparently ; Claude is paid, the fallbacks are free. Claude's signed blocks are kept within a turn, and a turn can switch provider midway |
| Voice | Browser records WAV → `/api/voice/transcribe` → Gemini | The browser speech API fails in Brave and Firefox. Silence is refused in code before a model hears it, because models invent orders from silence. While an order awaits a yes, speech waits in the text box: a misheard word must not place it. Replies are streamed as they are spoken, so sound starts after about a second instead of five |
| Agent memory | Cart ids and last suggested dishes are put in the prompt each turn | Earlier turns are replayed as text, so "make it 3" or "add the first one" would otherwise make the model guess an id |
| Streaming | SSE with `no-transform`, 50s turn deadline | Proxies must not gzip (and so buffer) the stream; the turn ends cleanly before the 60s function limit |
| Rate limits | In memory, per instance | No extra service to run; slows abuse but is not a global quota |
| Order simulator | Lazy time-based (`ORDER_STAGE_SECONDS=15`) | Zero background workers needed; `CANCELLED` is strictly immutable and never transitions forward |
| Raw descriptions | Keep raw + `<untrusted_restaurant_data>` + `security_flags` | Honestly tests injection resistance rather than stripping test strings |
| Frontend XSS safety | Pure React `SafeMessageText` parser | Zero `dangerouslySetInnerHTML` on LLM output or restaurant text |
