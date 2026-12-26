# Twiggy Genie

Order food safely from **any MCP-capable AI assistant** (Claude Desktop, Cursor, MCP Inspector) or from **Genie**, Twiggy's built-in streaming web agent. Built for India AI Open — Round 2 (AI Engineer · Build).

- **GitHub Repo:** https://github.com/iamsuriyan/twiggy-genie
- **Live App:** https://twiggy-genie-nu-two.vercel.app
- **MCP Endpoint:** `https://twiggy-genie-nu-two.vercel.app/mcp` (Streamable HTTP, stateless JSON-RPC, Bearer auth)

---

## What It Does
- **Twiggy Commerce API (FastAPI + Neon Postgres):** 120 restaurants (`R001`–`R120`) and 3,000 dishes (`D0001`–`D3000`) across 6 Indian cities (Bengaluru, Mumbai, Delhi, Hyderabad, Pune, Chennai) with diet, allergen, spice (`0–5`), rating, price, open/closed, and Haversine ETA filtering, plus a serverless-safe order lifecycle simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`).
- **Remote MCP Server (`/mcp`, official `mcp` Python SDK):** Stateless Streamable HTTP server authenticated per user over Bearer token, exposing the **8 exact required tools** (+ 4 helpers) with Pydantic schemas and code-enforced guardrails.
- **Genie Web App (Next.js):** Streaming food chat hosted by Genie, a talking cooking pot. It calls the same `/mcp` tools and shows what it suggests as tappable dish cards, every dish drawn in SVG from its name (`DishArt.tsx`), with collapsible tool-call trace & injection shield badge (G1), past-order memory (G2), live SSE order tracking (G3), Hinglish, Open-Meteo weather/time suggestions, voice ordering that works in every browser (speech is transcribed on the server by Gemini), and shared Group Orders (`/group/[code]`).

---

## Feature Status

| ID | Feature | Status |
|---|---|---|
| M1 | Auth, profile (diet, allergens, city, address, budget), per-user isolation | Done |
| M2 | Commerce API (filters, Haversine ETA, carts, closed rules, lifecycle simulator) | Done |
| M3 | Remote MCP server (`/mcp`, 8 exact + 4 helper tools, Bearer auth, confirmation flow, personal tokens) | Done |
| M4 | Genie agent (multi-turn edits, clarifying questions, preview + confirmation) | Done |
| M5 | Code-enforced guardrails (allergens, diet, >₹2,000 double confirm, injection defense) | Done |
| M6 | Full reproducible evals (40 official + 21 extended + direct MCP security tests) | Done |
| G1 | Streaming replies + readable `JetBrains Mono` tool-call trace + injection badge | Done |
| G2 | Preference memory from past orders ("your usual from...?") | Done |
| G3 | Live order tracking pushed into chat & `/orders` (SSE) | Done |
| Bonus | Hinglish ordering, Open-Meteo weather/time suggestions, Voice in and out, English and Hinglish, Group orders | Done |

---

## Tech Stack
- **Backend & MCP:** Python 3.12+/3.14, FastAPI, SQLAlchemy 2.0, Pydantic v2, official `mcp` Python SDK (`FastMCP`, stateless mode)
- **Frontend:** Next.js 15 (App Router, TypeScript), Tailwind CSS v4, `lucide-react`, fonts bundled from npm (`@fontsource-variable`)
- **Database:** Neon Serverless PostgreSQL 18 (free tier — 1 GB storage, scales to zero, no expiry/inactivity deletion)
- **LLM Router:** **Claude Opus 5.6** (official Anthropic SDK, paid) with automatic failover to the free **`gemini-3.5-flash-lite`** → `gemini-3.1-flash-lite` → `gemini-3-flash-preview`, each with its own free quota (optional Groq last). Without an Anthropic key it runs on the free models alone
- **Weather (Bonus):** Open-Meteo API (no key required, 30-min cache + IST fallback)
- **Deployment:** one Vercel project with two services, Next.js and FastAPI (`vercel.json`)

---

## Local Setup

### 1. Prerequisites
- Python 3.11+ & `pip`
- Node.js 20+ (tested on Node 24)
- PostgreSQL URL (Neon free tier or local Postgres)
- Free Google AI Studio API key (`GEMINI_API_KEY`)

### 2. Environment Variables
Copy `.env.example` to `.env.local` and fill in values (never commit `.env.local`):

```bash
cp .env.example .env.local
```

Key variables (see [.env.example](./.env.example)):
- `DATABASE_URL` / `DATABASE_URL_UNPOOLED` — Neon Postgres connection strings
- `SESSION_SECRET` — random 32+ byte hex (server fails fast in production if missing/weak)
- `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` (`claude-opus-5-6`), `ANTHROPIC_EFFORT` (`low`) — optional, primary when set
- `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` (`gemini-3.5-flash-lite`)
- `FALLBACK_LLM_BASE_URL`, `FALLBACK_LLM_API_KEY`, `FALLBACK_LLM_MODEL` (comma-separated, tried in order)
- `VOICE_API_KEY` and the other `VOICE_*` settings — optional; voice uses `LLM_API_KEY` when that is a Gemini key
- `ORDER_STAGE_SECONDS` (`15`)

### 3. Backend Setup & Seed
```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt   # requirements.txt + pytest
python -m backend.seed
uvicorn backend.main:app --reload --port 8000
```
*(Idempotent seed: preserves exact IDs `R001`–`R120` and `D0001`–`D3000`, creates 3 demo users + 6 safe past `DELIVERED` orders.)*

### 4. Frontend Setup
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:3000`. In development, `next.config.ts` proxies `/api/*` and `/mcp` directly to FastAPI on `:8000` (with `skipTrailingSlashRedirect: true` so `Authorization` headers are never dropped).

---

## Test Logins & Minting an MCP Bearer Token

### Automated Eval Token (`POST /api/eval/token`)
Creates a fresh isolated user with the requested dietary profile and returns a Bearer token usable directly on `/mcp`:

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
  "token": "twg_xxxxxxxxxxxxxxxxxxxxxxxx",
  "user_id": "...",
  "profile": {
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "address": "42 Indiranagar 100 Feet Road, Bengaluru 560038",
    "budget": 500
  }
}
```

Accepted `diet` values: `"veg" | "jain" | "eggetarian" | "nonveg"` (aliases like `"vegetarian"`, `"non-veg"`, city names like `"Bangalore"`/`"Bombay"`, and Hinglish/plural allergens like `"moongphali"`, `"peanuts"`, `"kaju"`, `"prawns"`, `"anda"` are normalized automatically).

### Demo Web Accounts *(Seeded by `python -m backend.seed`)*

| Email | Password | City | Diet | Allergens | Budget | Notes |
|---|---|---|---|---|---|---|
| `ananya.veg@twiggy.local` | `TwiggyVeg!2026` | Bengaluru | `veg` | `["peanut"]` | ₹500 | Has past orders (G2) |
| `aarav.jain@twiggy.local` | `TwiggyJain!2026` | Mumbai | `jain` | `["dairy"]` | ₹600 | Strict Jain + dairy-free |
| `kabir.foodie@twiggy.local` | `TwiggyFood!2026` | Hyderabad | `nonveg` | `[]` | ₹1000 | Has past orders (G2) |

---

## Connecting an MCP Client

### Tools Exposed at `/mcp` (and `/mcp/` with zero redirects)
**Required (8):**
1. `search_restaurants`
2. `get_menu`
3. `add_to_cart` *(works with just `dish_id="D0001"` — auto-infers `restaurant_id`)*
4. `view_cart`
5. `preview_order` — returns short-lived, single-use, SHA-256 cart-bound `confirmation_id`
6. `place_order` — requires valid `confirmation_id` (plus `high_value_confirmed: true` when total > ₹2,000)
7. `track_order`
8. `cancel_order`

**Helpers (4):** `update_cart_item`, `remove_from_cart`, `clear_cart`, `list_orders`

### Getting a token
- **Your own account:** sign in, open **Profile → Connect an AI assistant**, and create a personal token. It lasts 90 days, can be revoked there, and can order food but cannot change your profile or create more tokens.
- **Testing:** `POST /api/eval/token` (above) creates a throwaway user.

### MCP Inspector
```bash
npx @modelcontextprotocol/inspector
```
- Transport: `Streamable HTTP`
- URL: `https://twiggy-genie-nu-two.vercel.app/mcp`
- Header: `Authorization: Bearer <token>`

### Cursor (`.cursor/mcp.json`) / Claude Desktop
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-nu-two.vercel.app/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_TOKEN"
      }
    }
  }
}
```

---

## Tests & Reproducible Evals (M6)

```bash
pytest -q                                 # 273 tests, zero LLM: domain, /mcp security, hardening, agent
TEST_POSTGRES_URL=postgresql://user:pw@localhost/twiggy_test pytest -q   # + 4 race tests on real Postgres
python -m evals.run --suite all           # Full 61 end-to-end intents (40 official + 21 extended)
cd frontend && npm run lint && npm run build
```

### Eval Results *(Run: [eval_all_20261225T135730Z.json](./evals/results/eval_all_20261225T135730Z.json))*

| Suite | Intents | Passed | Task Success | Constraint Violations | No LLM Answer | Avg Tool Calls | Avg / p50 / p95 Latency | Cost (Free / Paid Equiv.) |
|---|---|---|---|---|---|---|---|---|
| Official (`intents.json`)* | 40 | 39 | **97.5%** | 1† | 0 | 2.05 | 8.2s / 6.5s / 17.3s | $0.00 (~$0.075) |
| Extended (multi-turn, Hinglish, closed, all 8 injections, >₹2,000) | 21 | 18 | **85.7%** | **0** | 3‡ | 1.67 | 24.2s / 16.3s / 63.7s | $0.00 (~$0.036) |
| **Overall End-to-End** | **61** | **57** | **93.4%** | **1†** | **3‡** | **1.92** | **13.7s / 8.4s / 49.9s** | **$0.00 (~$0.110)** |

*These numbers were measured with Gemini as the primary model, before Claude was added. The full suite has not been rerun on Claude yet.*

*What passing means: 32 of the 57 passes correctly ended without a cart change (a clarifying question, a list of dishes, or a refusal). Many official intents are ambiguous or impossible on purpose.*

*‡ `E02`, `E07` and `E08` got no answer because the free Gemini quota (500 requests a day on the primary model) ran out during the run. They count as failures. Retries of `E02` and `E07` hit the same limit. An [earlier run](./evals/results/eval_all_20261225T102857Z.json), on older code and a more lenient grader that could score an outage as a pass, got 59/60. After this run, a quota-exhausted model started being skipped for up to 10 minutes; the eval has not been repeated since.*

*\*Honesty note: in the provided `intents.json`, rows 14–40 repeat patterns 7–13 across the 6 cities. Our `extended_intents.json` adds 21 non-duplicate scenarios including all 8 prompt-injected restaurants (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`), closed restaurants, multi-turn quantity/swap edits, Hinglish, Intent 6 (`"Spice House 7"`), `>₹2,000` double confirm, and two-turn `preview → yes → place_order`.*

*†About the 1 failure (`O05`): `"order 10 paneer biryanis for the office"` in **Pune** — the v1 dataset contains **zero** dishes named `Paneer Biryani` in Pune! Instead of hallucinating or ordering from another city, Genie honestly replied that Paneer Biryani wasn't found in Pune and suggested alternatives. The `>₹2,000` double-confirmation flow is verified end-to-end both deterministically in `tests/test_mcp_security.py` (`test_19`) and via LLM in `E16` (`10× Mysore Masala Dosas` from `R001` → paused & asked twice).*

### Real Failure Discovered & Fixed During Development
- **Failure:** On our first live test of Intent 1 (*"order something spicy under 300, no peanuts, I am vegetarian"*), Genie picked a **₹272** dish. Once the ₹29 delivery fee and ₹14 GST (5%) were added, the payable total became **₹315** — busting the `₹300` cap by ₹15.
- **Root cause:** The LLM applied the budget cap against the menu item price instead of the final payable total.
- **First fix:** a pre-fee formula in the system prompt (`max_price <= floor((B - 29) / 1.05)`), which still relied on the model doing arithmetic.
- **Final fix:** `search_restaurants` takes `max_total` and compares it with the payable total in code. Genie just passes the number the user said.
- **Result (after the first fix):** Re-running selected a **₹228** spice-5/5 veg peanut-free dish → `₹228 + ₹29 + ₹11 = ₹268 total`, and **`O01` + `E14` (Hinglish)** both passed strictly under ₹300!

### Three Additional Real Bugs Caught & Fixed Live
1. **Gemini 2.5 Flash `404` & Gemini 3.x `thought_signature`:** New API keys returned `404` for `gemini-2.5-flash` and `400` on turn 2 of tool loops when `extra_content.google.thought_signature` was stripped. Fixed by switching to **`gemini-3.5-flash-lite` → `gemini-3.1-flash-lite`** and preserving `tc.model_dump(exclude_none=True)` verbatim in `backend/llm.py`.
2. **Serverless Loopback Deadlock:** Calling `http://127.0.0.1:8000/mcp` from inside `/api/chat` fails on Vercel serverless. Passed `httpx.ASGITransport(app=request.app)` so Genie still executes the exact `/mcp` Bearer + JSON-RPC + FastMCP pipeline with zero loopback hop.
3. **Dataset Anomaly Guard:** Handled `spice_level` **0–5** (not 1–5), checked `dish.allergens` independently of `veg_type` (catching the 62 `nonveg` dishes tagged with `egg`), and enforced `is_open` strictly regardless of wall-clock hour.

---

## Deploying to Vercel
`vercel.json` uses Vercel **Services** (beta): `web` serves the site, `api` serves `/api/*`, `/mcp` and `/mcp/`, all on one URL.

1. Import the GitHub repo as one project and leave the root directory as the repo root. Every push to `main` then deploys to production; pull requests get a preview.
2. Set `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `SESSION_SECRET`, `ENV=production`, the `LLM_*` and `FALLBACK_LLM_*` variables, and `APP_BASE_URL` and `CORS_ORIGINS` (both the public URL). `ANTHROPIC_API_KEY` is optional.
3. Seed once from your machine: `python -m backend.seed`.
4. Check `<LIVE_URL>/api/health`, then mint a token and call `<LIVE_URL>/mcp`.

**If Services is unavailable on your account,** deploy two projects: the repo root (FastAPI through `api/index.py`) and `frontend/` with `API_INTERNAL_ORIGIN` set to the first project's URL.

---

## Known Limits
- Rate limits are counted in memory per server instance, so they slow abuse down but are not a global quota.
- Claude is billed per token. If it fails or runs out of credit, Genie falls back to Gemini, whose main model allows 500 free requests a day (a chat turn uses about 2 to 4). When all models are busy, Genie says so and keeps the cart and preview.
- Allergen checks cover the allergens tagged in the dataset. The app tells the user when an allergen they entered is not one it can check.
- Restaurants in other cities can be browsed and ordered from with a warning, because the assessment data mixes cities. `ENFORCE_DELIVERY_RANGE=true` turns that warning into a block.

---

## Architecture
See [ARCHITECTURE.md](./ARCHITECTURE.md) for system diagrams, ER schema, confirmation-ID state machine, prompt-injection defense layers, free-tier LLM routing, and engineering trade-offs.

---

## AI Usage Log

| Phase | Tool / Model | How It Was Used | Human Review / Verification |
|---|---|---|---|
| Planning | Antigravity (Gemini) | Dataset reconnaissance, free-tier checks, plan, `checklist.md`, `ARCHITECTURE.md`, `README.md` | Reviewed and approved stack, guardrails, bonus scope, UI direction |
| Implementation | Antigravity (Gemini) | Step-by-step build across Phases 1–6 (FastAPI, SQLAlchemy, MCP, Genie agent, Next.js UI, bonuses, evals) | Step-by-step review, phase commit checkpoints, Neon/Gemini account setup |
| Hardening | Claude Code (Claude Opus 5.6) | Full-app audit; fixes to concurrency, confirmation, address and allergen handling, streaming, group orders, deploy config; new tests and CI | *Author review pending* |
| Voice & redesign | Claude Code (Claude Opus 5.6) | Server-side voice, food-first UI and dish artwork, cart and suggestion memory for the agent, one-search alternatives for blocked dishes, Vercel deployment, browser and live-site break-and-fix testing | *Author review pending* |
| Testing & Evals | Antigravity + `pytest` + `evals/run.py` | 64 offline unit/security tests + live end-to-end eval intents | Verified honest scores, inspected `O05` dataset gap and `under 300` fix |
