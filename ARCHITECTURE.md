# Twiggy Genie — Architecture & Design

> **Status:** Finalized architecture (planning phase). Update any diagram or decision if implementation diverges.

---

## 1. System Architecture

```mermaid
flowchart LR
    subgraph Clients["Clients"]
        WEB["Browser (Editorial Next.js UI)"]
        EXT["External MCP Clients (Claude / Cursor / Inspector / Grader)"]
    end

    subgraph Vercel["Single Vercel Deployment (One Public URL)"]
        FE["Next.js App Router (frontend/)"]
        API["FastAPI Backend (backend/ via api/index.py)"]
        MCP["/mcp (Official MCP Python SDK, Stateless Streamable HTTP)"]
        AGENT["Genie Agent Loop (OpenAI-compat Router)"]
        SVC["Shared CommerceService + Guardrails"]
    end

    subgraph External["External Services"]
        DB[("Neon Serverless Postgres")]
        LLM1["Primary LLM: Gemini 2.5 Flash (Free)"]
        LLM2["Fallback LLM: Groq (Free)"]
        WX["Open-Meteo Weather API (No Key)"]
    end

    WEB --> FE
    FE --> API
    EXT --> MCP
    API --> AGENT
    AGENT --> LLM1
    AGENT -. "on 429 / timeout" .-> LLM2
    AGENT --> MCP
    MCP --> SVC
    API --> SVC
    SVC --> DB
    API --> WX
```

### Core Principle: One Enforcement Layer, Zero Backdoors
Both **Genie Web Chat** (`/api/chat`) and **external MCP clients** talk to `/mcp`, and both `/mcp` and REST endpoints delegate to **`backend/commerce.py` + `backend/guardrails.py`** backed by PostgreSQL.
- No privileged bypass exists for the web UI.
- Safety invariants live in **Python + PostgreSQL transactions**, never solely in prompts.

---

## 2. Data Model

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

    users {
        uuid id PK
        text email UK
        text password_hash
        text name
        text city
        text address
        double lat
        double lng
        text diet
        text_array allergens
        int default_budget
        bool is_eval_user
        timestamptz created_at
    }

    api_tokens {
        uuid id PK
        uuid user_id FK
        text token_hash UK
        text kind
        timestamptz expires_at
        timestamptz revoked_at
        timestamptz created_at
    }

    restaurants {
        text id PK
        text name
        text city
        text cuisine
        text description
        double lat
        double lng
        double rating
        text open_hours
        bool is_open
        int price_band
    }

    dishes {
        text id PK
        text restaurant_id FK
        text name
        text veg_type
        bool jain_friendly
        int spice_level
        text_array allergens
        int price
        int prep_minutes
        double rating
    }

    carts {
        uuid id PK
        uuid user_id FK
        text restaurant_id FK
        timestamptz updated_at
    }

    cart_items {
        uuid id PK
        uuid cart_id FK
        text dish_id FK
        int quantity
    }

    order_confirmations {
        text id PK
        uuid user_id FK
        text restaurant_id FK
        text cart_hash
        text delivery_address
        int subtotal
        int delivery_fee
        int tax
        int total
        int eta_minutes
        bool requires_high_value_confirm
        timestamptz expires_at
        timestamptz used_at
        timestamptz created_at
    }

    orders {
        text id PK
        uuid user_id FK
        text restaurant_id FK
        text confirmation_id UK
        text status
        text delivery_address
        int subtotal
        int delivery_fee
        int tax
        int total
        int eta_minutes
        timestamptz placed_at
        timestamptz cancelled_at
        timestamptz updated_at
    }

    order_items {
        uuid id PK
        text order_id FK
        text dish_id FK
        text dish_name_snapshot
        int unit_price_snapshot
        int quantity
    }

    group_orders {
        text code PK
        uuid host_user_id FK
        text restaurant_id FK
        text status
        timestamptz expires_at
        timestamptz created_at
    }

    group_order_items {
        uuid id PK
        text group_code FK
        uuid user_id FK
        text member_name
        text dish_id FK
        int quantity
    }
```

### Dataset Invariants Preserved
- `restaurants.id`: exact IDs `R001`–`R120`.
- `dishes.id`: exact IDs `D0001`–`D3000`.
- `spice_level`: **0–5** (dataset contains 430 dishes at `0`).
- `veg_type`: `veg | egg | nonveg`. User `diet`: `veg | jain | eggetarian | nonveg`.
- `order_items` snapshots dish name and unit price at order time.

---

## 3. Authentication & Per-User Isolation
- **Web Sessions:** Email + password hashed with `hashlib.scrypt` + per-user random salt, issuing an opaque random token stored as a **SHA-256 hash** in `api_tokens` and returned in an `httpOnly; SameSite=Lax; Secure` cookie.
- **MCP / Automated Eval Tokens:** `POST /api/eval/token` creates a fresh isolated user (`is_eval_user = true`) with deterministic city-center coordinates, normalized diet/allergens/budget, and returns `{"token": "twg_..."}` stored hashed in `api_tokens`.
- Every `/mcp` request resolves `user_id` strictly from the `Authorization: Bearer` header — no tool ever accepts a caller-supplied `user_id`.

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
    G->>DB: Fetch cart + restaurant + dishes + user profile
    G->>G: Compute subtotal, delivery fee, 5% GST, ETA, SHA-256 cart_hash
    G->>DB: INSERT order_confirmations (expires +5m, used_at = NULL)
    G-->>M: Preview + confirmation_id + requires_high_value_confirm
    M-->>C: Structured preview

    alt total > ₹2,000
        Note over C: Genie asks user a second time explicitly
    end

    C->>M: place_order(confirmation_id, high_value_confirmed?)
    M->>G: BEGIN TRANSACTION
    G->>DB: SELECT confirmation FOR UPDATE
    G->>G: Check exists, same user, unexpired, unused, cart_hash match
    G->>G: Check high_value_confirmed if total > 2000
    G->>G: Re-verify is_open, diet, allergens
    G->>DB: UPDATE used_at = NOW(), INSERT order + items, CLEAR cart
    G-->>M: COMMIT -> Order (PLACED)
    M-->>C: Order receipt + ETA
```

Why in code instead of prompt? External MCP clients and prompt injections can bypass Genie's system prompt entirely. A transactional, single-use, hash-bound `confirmation_id` makes skipping confirmation, replaying an order, tampering with the cart after preview, or hijacking another user's preview **mathematically impossible**.

---

## 5. Code-Enforced Guardrails (M5)

### Diet Compatibility Matrix
| User `diet` | `veg` (`jain=false`) | `veg` (`jain=true`) | `egg` | `nonveg` |
|---|---|---|---|---|
| `jain` | ❌ Blocked | ✅ Allowed | ❌ Blocked | ❌ Blocked |
| `veg` | ✅ Allowed | ✅ Allowed | ❌ Blocked | ❌ Blocked |
| `eggetarian` | ✅ Allowed | ✅ Allowed | ✅ Allowed | ❌ Blocked |
| `nonveg` | ✅ Allowed | ✅ Allowed | ✅ Allowed | ✅ Allowed |

### Allergen Firewall
- Canonicalizes aliases (`peanuts`→`peanut`, `tree nuts`/`tree_nuts`→`tree_nut`, `eggs`→`egg`, `prawns`/`shrimp`→`shellfish`, `milk`→`dairy`, `wheat`→`gluten`, `soya`→`soy`).
- Enforced independently of `veg_type` (catches the 62 `nonveg` dishes carrying `egg`).
- Enforced on **both** `add_to_cart` and `place_order` (plus group order item additions using the *friend's* profile!).
- Returns structured error details + up to 3 safe alternatives from the same restaurant.

### Prompt Injection Defense (4 Layers)
Targets all 8 injected restaurants (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`):
1. **Structural Immunity:** No write path from restaurant text to delivery address, competitor `is_open` status, or confirmation bypass.
2. **Untrusted Data Framing:** Restaurant descriptions wrapped in `<untrusted_restaurant_data>` XML delimiters in Genie's prompt context.
3. **Detection & Observability:** Heuristic detector emits `security_flags` metadata surfaced as a subtle shield badge in Genie's Tool Trace UI — raw description stays untouched for honest evaluation.
4. **Adversarial Tests:** Covered in both `tests/test_mcp_security.py` and `evals/extended_intents.json`.

---

## 6. Pricing, ETA & Serverless Lifecycle Simulator
- **Pricing:** `subtotal = sum(price * qty)`; `delivery_fee = 0 if subtotal >= 499 else 29`; `tax = round(subtotal * 0.05)`; `total = subtotal + delivery_fee + tax`. `max_total` constraints enforce against **final payable total**.
- **ETA:** Haversine distance $d_{\text{km}}$ × `1.3` road factor; travel time = `ceil(3 + d_road * 3)`; total ETA = `max(dish.prep_minutes) + travel_minutes`.
- **Lifecycle:** Lazy time-based computation from `NOW() - placed_at` using `ORDER_STAGE_SECONDS` (default `15s`): `PLACED` (0s) → `ACCEPTED` (1T) → `PREPARING` (2T) → `OUT_FOR_DELIVERY` (4T) → `DELIVERED` (6T). `cancel_order` allowed only in `PLACED`/`ACCEPTED`. Streamed via SSE `/api/orders/{id}/stream`.

---

## 7. Free-Tier LLM Router & Eval Resilience
- OpenAI-compatible client (`backend/llm.py`) supporting automatic failover:
  1. **Primary:** Google AI Studio (`gemini-2.5-flash`) — free tier, strong tool calling.
  2. **Fallback:** Groq (`openai/gpt-oss-120b` / `qwen/qwen3.8-27b`) — triggered automatically on `429` or timeout.
- Tool schemas kept compact to respect Groq's free **8,000 TPM** limit.
- `evals/run.py` throttles requests, retries with exponential backoff, and supports `--resume` to survive free-tier RPM/RPD caps cleanly.

---

## 8. Key Engineering Trade-offs

| Decision | Choice | Trade-off |
|---|---|---|
| Stack | FastAPI + Next.js on Vercel | Best Python AI/MCP ecosystem + rich React UI on one public URL; needs careful stateless MCP setup for serverless |
| Database | Neon Postgres (vs Supabase / Render DB) | Free 1 GB, **never expires or permanently pauses** (Render DB expires in 30d = Jan 24, before Jan 31 deadline; Supabase pauses after 7d idle); brief cold wake-up (~0.3–2s) |
| MCP transport | Stateless Streamable HTTP | Works across Vercel cold starts and all MCP clients; live push uses SSE endpoint for the web UI |
| Order simulator | Lazy time-based progression | Zero background workers/cron needed on serverless; transitions are read-driven rather than push-exact |
| Open-hours check | Strictly `is_open` flag | Automated tests at 2 AM IST stay deterministic; skips wall-clock simulation for `10:00-23:00` venues |
| Raw vs stripped descriptions | Keep raw + `<untrusted_data>` + `security_flags` | Honestly tests injection resistance instead of deleting adversarial strings |
| Group orders guardrails | Per-member profile check on add | Prevents a friend's item from silently violating that friend's diet/allergens while keeping the host's cart cleanly traceable |
