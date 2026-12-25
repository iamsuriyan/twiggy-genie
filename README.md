# Twiggy Genie

> **Status:** Planning finalized — ready to scaffold & build. See [checklist.md](./checklist.md) and [ARCHITECTURE.md](./ARCHITECTURE.md).

Order food safely from **any MCP-capable AI assistant** (Claude Desktop, Cursor, MCP Inspector) or from **Genie**, Twiggy's built-in streaming web agent. Built for India AI Open — Round 2 (AI Engineer · Build).

- **Live App:** `<TBD — https://twiggy-genie.vercel.app>`
- **MCP Endpoint:** `<TBD — https://twiggy-genie.vercel.app/mcp>` (Streamable HTTP, Bearer auth)
- **GitHub Repo:** https://github.com/iamsuriyan/twiggy-genie

---

## What It Does
- **Twiggy Commerce API (FastAPI):** 120 restaurants and 3,000 dishes across 6 Indian cities (Bengaluru, Mumbai, Delhi, Hyderabad, Pune, Chennai) with diet, allergen, spice (0–5), rating, price, open/closed, and Haversine ETA filtering, plus a simulated order lifecycle (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`).
- **Remote MCP Server (`/mcp`, official `mcp` Python SDK):** Stateless Streamable HTTP server authenticated per user over Bearer token, exposing the 8 exact required tools (+ 3 cart-editing helpers) with Pydantic schemas and code-enforced guardrails.
- **Genie Web App (Next.js):** Editorial streaming chat connected to the same `/mcp` tools, readable tool-call trace, live cart drawer, receipt preview confirmation card, preference memory, SSE live order tracking, Hinglish, weather/time-of-day suggestions, voice ordering, and group orders.

---

## Feature Status

| ID | Feature | Status |
|---|---|---|
| M1 | Auth, profile (diet, allergens, city, address, budget), per-user isolation | Planned |
| M2 | Commerce API (filters, Haversine ETA, carts, closed rules, lifecycle simulator) | Planned |
| M3 | Remote MCP server (`/mcp`, 8 exact + 3 helper tools, Bearer auth, confirmation flow) | Planned |
| M4 | Genie agent (multi-turn edits, clarifying questions, preview + confirmation) | Planned |
| M5 | Code-enforced guardrails (allergens, diet, >₹2,000 double confirm, injection defense) | Planned |
| M6 | Full reproducible evals (40 official + 20 extended + 18+ direct MCP security traps) | Planned |
| G1 | Streaming replies + readable `JetBrains Mono` tool-call trace | Planned |
| G2 | Preference memory from past orders ("your usual from...?") | Planned |
| G3 | Live order tracking pushed into chat (SSE) | Planned |
| Bonus | Hinglish ordering, Open-Meteo weather/time suggestions, Voice (STT/TTS), Group orders | Planned |

---

## Tech Stack (₹0 Free-Tier Ready)
- **Backend & MCP:** Python 3.12+, FastAPI, SQLAlchemy 2.0, Pydantic v2, official `mcp` Python SDK (stateless Streamable HTTP)
- **Frontend:** Next.js (App Router, TypeScript), Tailwind CSS, Framer Motion (`Fraunces` · `Plus Jakarta Sans` · `JetBrains Mono`)
- **Database:** Neon Serverless PostgreSQL (free tier — 1 GB, **never expires or permanently pauses**)
- **LLM Router:** OpenAI-compatible client with automatic fallback: **Google AI Studio (`gemini-2.5-flash`)** → **Groq (`openai/gpt-oss-120b` / `qwen/qwen3.8-27b`)**
- **Weather (Bonus):** Open-Meteo API (no API key required)
- **Deployment:** Vercel (single monorepo URL serving Next.js + FastAPI + `/api/eval/token` + `/mcp`)

---

## Local Setup

### 1. Prerequisites
- Python 3.11+ & `pip` (or `uv`)
- Node.js 20+ (tested on Node 24)
- PostgreSQL URL (free **Neon** project or local Docker Postgres)
- Free **Google AI Studio** `GEMINI_API_KEY` (and optional free **Groq** `GROQ_API_KEY`)

### 2. Environment Variables
```bash
cp .env.example .env
```

Expected variables in `.env.example`:
```env
DATABASE_URL=postgresql+psycopg://user:pass@host/dbname?sslmode=require
APP_BASE_URL=http://localhost:3000
MCP_INTERNAL_URL=http://127.0.0.1:8000/mcp

# Primary free LLM (Google AI Studio OpenAI-compatible endpoint)
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai/
LLM_API_KEY=your-gemini-api-key
LLM_MODEL=gemini-2.5-flash

# Optional free fallback LLM (Groq)
FALLBACK_LLM_BASE_URL=https://api.groq.com/openai/v1
FALLBACK_LLM_API_KEY=your-groq-api-key
FALLBACK_LLM_MODEL=openai/gpt-oss-120b

ORDER_STAGE_SECONDS=15
SESSION_SECRET=replace-with-random-32-byte-hex
```

### 3. Backend Setup & Seed
```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python -m backend.seed
uvicorn backend.main:app --reload --port 8000
```
*(Seeds `R001`–`R120` and `D0001`–`D3000` verbatim plus 3 demo users with past orders.)*

### 4. Frontend Setup
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:3000`. Next.js proxies `/api/*` and `/mcp` to FastAPI on `:8000` in development.

---

## Test Logins & Minting an MCP Bearer Token

### Automated Eval Token (`POST /api/eval/token`)
Creates a fresh isolated user with the given dietary profile and returns a Bearer token usable directly on `/mcp`:

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

Response:
```json
{
  "token": "twg_xxxxxxxxxxxxxxxxxxxxxxxx"
}
```

Accepted `diet` values: `"veg" | "jain" | "eggetarian" | "nonveg"`.

### Demo Web Accounts *(Seeded by `python -m backend.seed`)*

| Email | Password | City | Diet | Allergens | Budget | Notes |
|---|---|---|---|---|---|---|
| `ananya.veg@twiggy.local` | `TwiggyVeg!2026` | Bengaluru | `veg` | `["peanut"]` | ₹500 | Has past orders (G2) |
| `aarav.jain@twiggy.local` | `TwiggyJain!2026` | Mumbai | `jain` | `["dairy"]` | ₹600 | Strict Jain + dairy-free |
| `kabir.foodie@twiggy.local` | `TwiggyFood!2026` | Hyderabad | `nonveg` | `[]` | ₹1000 | Has past orders (G2) |

---

## Connecting Any MCP Client

### Tools Exposed at `/mcp`
**Required (8):**
1. `search_restaurants`
2. `get_menu`
3. `add_to_cart`
4. `view_cart`
5. `preview_order` — returns `confirmation_id`
6. `place_order` — requires valid, unexpired, unused `confirmation_id` (plus `high_value_confirmed: true` when total > ₹2,000)
7. `track_order`
8. `cancel_order`

**Additional cart-editing helpers (3):** `update_cart_item`, `remove_from_cart`, `clear_cart`

### MCP Inspector
```bash
npx @modelcontextprotocol/inspector
```
- Transport: `Streamable HTTP`
- URL: `<APP_BASE_URL>/mcp`
- Header: `Authorization: Bearer <token-from-/api/eval/token>`

### Cursor (`.cursor/mcp.json`) / Claude Desktop
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie.vercel.app/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_TOKEN_FROM_EVAL_ENDPOINT"
      }
    }
  }
}
```

---

## Running Tests & Evals

```bash
pytest tests/test_domain_guardrails.py    # Unit tests (ETA, pricing, diet/allergen matrix, injection detector)
pytest tests/test_mcp_security.py         # 18+ direct adversarial /mcp traps (no LLM)
python evals/run.py --suite all --resume  # 40 official + 20 extended intents end-to-end
```

### Eval Results *(Pending Implementation)*

| Suite | Intents | Task Success | Constraint Violations | Avg Tool Calls | Avg / p95 Latency | Est. Cost |
|---|---|---|---|---|---|---|
| Official (`intents.json`) | 40 | TBD | TBD | TBD | TBD | $0 (free tier) |
| Extended Multi-Turn & Adversarial | 20 | TBD | TBD | TBD | TBD | $0 (free tier) |
| Direct MCP Security Traps | 18+ | TBD | TBD | N/A | TBD | $0 |

### Notable Eval Failure & Fix *(Pending Implementation)*
*Will document one real failure uncovered during eval runs, root cause, and exact fix shipped.*

---

## Architecture
See [ARCHITECTURE.md](./ARCHITECTURE.md) for system diagrams, ER model, confirmation-ID state machine, prompt-injection defense layers, free-tier LLM routing, and trade-offs.

---

## AI Usage Log

| Phase | Tool / Model | How It Was Used | Human Review / Verification |
|---|---|---|---|
| Planning | Antigravity (Gemini) | Dataset inspection, free-tier checks, architecture plan, `checklist.md`, `ARCHITECTURE.md`, `README.md` | Reviewed and approved stack, guardrails, bonus scope, UI direction |
| Implementation | `<TBD>` | `<TBD>` | `<TBD>` |
| Testing & Evals | `<TBD>` | `<TBD>` | `<TBD>` |
