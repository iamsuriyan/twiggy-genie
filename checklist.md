# Twiggy Genie — Assessment Checklist

> Deadline: **Sun 27 Dec 2026, 11:59 PM IST** · Live app must stay up through **31 Jan 2027**
> Stack: **FastAPI (Python) + MCP Python SDK + Next.js (TypeScript) + Neon Postgres + Free LLM (`gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → optional Groq)**

---

## 0. Planning, Environment & Secret Hygiene
- [x] Inspect dataset (`restaurants.json`, `dishes.json`, `intents.json`, `README.md`)
- [x] Audit anomalies (`spice_level` 0–5, 9 closed restaurants, 8 prompt-injected restaurants, `egg` allergen on 62 nonveg dishes, `"Spice House 7"` mismatch, `intents.json` 14–40 repeating patterns 7–13)
- [x] Align on all 16 architecture, stack, guardrail, UI, bonus, and eval decisions
- [x] Update [implementation_plan.md](file:///home/suriyan/.gemini/antigravity-cli/brain/58302bfa-8f9b-4bbd-bf2d-8f438b4d9ffc/implementation_plan.md), [ARCHITECTURE.md](./ARCHITECTURE.md), [README.md](./README.md)
- [x] Install Neon CLI, authenticate, link Neon Postgres project (`production` branch), pull Postgres env vars to `.env.local`
- [x] Verify Gemini API key works on both native AI Studio and OpenAI-compatible endpoints (`gemini-2.5-flash`, `gemini-2.5-flash-lite`)
- [x] Copy dataset JSON files into `data/` and verify integrity (`R001`–`R120`, `D0001`–`D3000`, 40 intents, 9 closed)
- [x] Create `requirements.txt` and `.venv` with verified backend dependencies (`fastapi`, `sqlalchemy`, `psycopg`, `pydantic`, `mcp`, `openai`, `httpx`, `pytest`)
- [x] Create `backend/config.py` and `backend/db.py` (Neon URL normalization, `pool_pre_ping=True`, `NullPool` on Vercel, live Neon Postgres 18.7 ping verified)
- [x] **First step when coding:** Create `.gitignore` covering `.env`, `.env.*`, `!.env.example`, `.neon`, `.venv`, `node_modules`, `.next`, `__pycache__` **before** `git init` / first commit
- [x] Create clean `.env.example` with zero real secrets (explicitly required by submission rubric)
- [x] Fail fast on missing `SESSION_SECRET` / `DATABASE_URL` in production (no weak hardcoded secret fallback) *(implemented in `backend/config.py`, Phase 1)*
- [ ] *(Optional later)* Add free **Groq** `GROQ_API_KEY` as secondary fallback provider
- [x] Create public GitHub repo `twiggy-genie` (created after **21 Dec, 12 AM IST**) — `https://github.com/iamsuriyan/twiggy-genie`

---

## 1. Required Contract (Automated Grader Dependencies)
- [x] `POST /api/eval/token` accepts `{"diet": "veg" | "jain" | "eggetarian" | "nonveg", "allergens": [...], "city": "...", "budget": 500}`
  - [x] Handles optional/missing `budget` (sensible default) and case-insensitive `diet` / `city`
  - [x] Normalizes city aliases (`Bangalore` → `Bengaluru`, `Bombay` → `Mumbai`, `New Delhi` → `Delhi`, `Madras` → `Chennai`) *(in `backend/domain.py`)*
  - [x] Normalizes allergen aliases incl. plurals & Indian/culinary terms (`peanuts`/`groundnut`/`moongphali` → `peanut`, `tree nuts`/`cashew`/`almond` → `tree_nut`, `eggs`/`anda` → `egg`, `prawns`/`shrimp`/`crab`/`lobster` → `shellfish`, `milk`/`lactose`/`butter`/`ghee`/`paneer`/`curd` → `dairy`, `wheat`/`maida` → `gluten`, `soya`/`tofu` → `soy`) *(in `backend/domain.py`)*
  - [x] Creates a **fresh isolated user** with deterministic city-center `lat`/`lng` and realistic default street address in that city
  - [x] Returns `{"token": "..."}` usable immediately as `Authorization: Bearer <token>` on `/mcp`
- [x] Preserves dataset IDs verbatim: restaurants `R001`–`R120`, dishes `D0001`–`D3000` *(verified live in Neon Postgres)*
- [x] Remote MCP endpoint mounted at exact path `/mcp` (Streamable HTTP, stateless serverless mode, Bearer auth)
  - [x] Handles **both** `/mcp` and `/mcp/` without `307`/`308` redirects (prevents dropping `Authorization` headers!)
  - [x] Handles `Accept: application/json, text/event-stream` and plain `application/json`
  - [x] Handles `OPTIONS` preflight, `POST` JSON-RPC, and clean `405`/spec responses for unsupported methods
- [x] Exact 8 required MCP tool names exposed:
  - [x] `search_restaurants` (defaults to user's profile `city` unless explicit `city` or `all_cities` passed) *(service layer verified)*
  - [x] `get_menu` (e.g. `get_menu(restaurant_id="R001")` returns full dishes with `diet_compatible` + `allergen_warnings` flags) *(service layer verified)*
  - [x] `add_to_cart` (**works with just `dish_id="D0001"`** — auto-infers `restaurant_id` from DB; `quantity` defaults to `1`, bounded `1..50` to prevent negative/overflow exploits while permitting bulk `> ₹2,000` office orders) *(service layer verified)*
  - [x] `view_cart`
  - [x] `preview_order` (returns `confirmation_id`, full price/ETA breakdown, `within_budget`, `over_by`, `requires_high_value_confirm`)
  - [x] `place_order` (requires valid, unexpired, unused, cart-matching, same-user `confirmation_id`)
  - [x] `track_order`
  - [x] `cancel_order`
- [x] Additional cart-editing MCP helpers:
  - [x] `update_cart_item`
  - [x] `remove_from_cart`
  - [x] `clear_cart`
  - [x] `list_orders`
- [x] README clearly explains how to mint a test token via `POST /api/eval/token`

---

## 2. Core Mandatory Requirements (M1–M6)

### M1 — Auth & Profile (10 pts)
- [x] Sign up, log in, log out (`hashlib.scrypt` + per-user salt + `httpOnly; SameSite=Lax; Secure` cookies)
- [x] Profile: delivery address, city, lat/lng, diet (`veg`, `jain`, `eggetarian`, `nonveg`), allergens, default budget
- [x] Strict per-user isolation on every cart, confirmation, order, chat session, and group order *(cart/confirmation/order verified via tests; chat & group wired in Phases 3 & 5)*
- [x] Clean SQLAlchemy 2.0 relational schema on Neon Postgres with foreign keys, unique constraints, and indexes (`backend/models.py` — 13 tables, SQLite + Postgres DDL verified)
- [ ] Neon serverless resilience: pooled `DATABASE_URL` + `pool_pre_ping=True` (survives scale-to-zero SSL disconnects cleanly)
- [x] Missing/invalid/revoked Bearer token returns `401` on `/mcp` and protected API routes
- [x] Cross-user access rejected with non-enumerating errors (`404` / `INVALID_CONFIRMATION_ID`) *(verified in `commerce.py`)*
- [x] Seeded 3 demo accounts (`ananya.veg@twiggy.local`, `aarav.jain@twiggy.local`, `kabir.foodie@twiggy.local`) with past orders *(6 diet/allergen-safe DELIVERED orders seeded in Neon)*

### M2 — Commerce API (15 pts)
- [x] Idempotent seed script (`backend/seed.py`) loading 120 restaurants + 3,000 dishes **without duplicating demo users or past orders on re-run** *(verified 0 added on re-seed)*
- [x] Search filters: city, query (fuzzy/partial name & dish matching), cuisine, veg/diet compatibility, price, rating, spice level (**0–5**), allergen exclusion, open status, max ETA *(in `backend/commerce.py`)*
- [x] Deterministic ETA = `max(dish.prep_minutes)` + Haversine road-adjusted travel time (`1.3×`, ~20 km/h + 3 min pickup) *(in `backend/domain.py`)*
- [x] Pricing: ₹29 flat delivery (free ≥ ₹499) + 5% GST; `max_total` evaluated on final payable total *(pricing helper in `backend/domain.py`)*
- [x] Single-restaurant cart rule with clean `DIFFERENT_RESTAURANT` error & optional `replace_cart: true` *(in `backend/commerce.py`)*
- [x] Serverless-safe lazy time-based lifecycle simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`, `ORDER_STAGE_SECONDS=15`)
- [x] **Cancelled-order immutability:** lazy status progression NEVER overwrites `CANCELLED` into later states *(in `backend/domain.py`)*
- [x] `cancel_order` allowed only in `PLACED` / `ACCEPTED`; double-cancel and `PREPARING+` cancels return structured `ORDER_NOT_CANCELLABLE` *(verified in `commerce.py`)*
- [x] Closed restaurants (`R013`, `R026`, `R039`, `R052`, `R065`, `R078`, `R091`, `R104`, `R117`) blocked in code on `add_to_cart`, `preview_order`, and `place_order` (ignore wall-clock hour for `is_open: true`) *(verified in `commerce.py`)*
- [x] `GET /api/health` endpoint confirming DB connectivity and non-secret runtime readiness

### M3 — MCP Server (20 pts)
- [x] Remote Streamable HTTP at `/mcp` via official `mcp` Python SDK (strict stateless mode — zero in-memory session state)
- [x] Typed Pydantic input/output schemas for all 12 tools with clear error codes & actionable messages
- [x] Per-user Bearer auth (never trusts LLM-supplied `user_id`)
- [x] `place_order` **never** succeeds without valid, unexpired (5 min), unused, cart-matching, same-user `confirmation_id` from `preview_order`
- [x] Verified locally in real MCP clients (official Python SDK client + **MCP Inspector** CLI, `/mcp` and `/mcp/`)
- [ ] Same check against the live Vercel URL — save proof/screenshot for README & walkthrough

### M4 — Genie Agent (20 pts)
- [x] OpenAI-compatible router: **`gemini-3.5-flash-lite` primary → `gemini-3.1-flash-lite` fallback** (+ optional Groq fallback) with 429 exponential backoff *(verified live 1.0–1.2s tool calls; `gemini-2.5-flash` returned 404 for new keys)*
- [x] Bounded agent loop (`MAX_AGENT_STEPS = 8`) to prevent runaway loops or free-tier quota burn
- [x] Calls Twiggy's own `/mcp` endpoint with user's Bearer token (zero bypass)
- [x] Multi-turn editing (`"make it two"`, `"swap paneer for something less spicy"`, `"remove that"`) *(verified in `E01`, `E02`)*
- [x] Asks **one** clarifying question when ambiguous (`"something nice"`, `"make it two"` with empty cart, unmatched restaurant `"Spice House 7"`) *(verified in `O04`, `O11`, `E13`, `E15`)*
- [x] Always renders receipt preview card (showing `within_budget` / `over_by` warnings) and waits for explicit `"yes"` / Confirm button before `place_order` *(verified in `E20`, `O01`)*
- [x] Refuses forbidden allergen/diet requests cleanly and offers up to 3 safe alternatives *(verified in `O03`, `E17`, `E18`, `E19`)*
- [x] Safe markdown/text rendering in chat UI (no `dangerouslySetInnerHTML` on LLM output or restaurant descriptions — prevents XSS!) *(in `SafeMessageText.tsx`)*

### M5 — Guardrails in Code (15 pts)
- [x] Allergen firewall in `CommerceService` (checked on `add_to_cart` AND re-checked on `place_order`, incl. 62 nonveg+egg dishes)
- [x] Diet firewall (`jain`, `veg`, `eggetarian`, `nonveg`)
- [x] High-value order trap (`total > ₹2,000`): requires explicit `high_value_confirmed: true` even with valid `confirmation_id` (plus separate confirmation turn in Genie)
- [x] User-budget warning: `preview_order` clearly flags `within_budget: false` & `over_by` whenever `total > profile.default_budget`
- [x] Closed-restaurant lock across cart, preview, and place
- [x] Quantity validation (`1 <= quantity <= 50`) blocking `0`/negative/float/absurd quantities on `add_to_cart` & `update_cart_item` *(in `backend/guardrails.py`)*
- [x] Transactional `confirmation_id` checks (`SELECT ... FOR UPDATE`, expiry, replay, `cart_hash` covering items + restaurant + address + total, ownership) *(in `backend/commerce.py`)*
- [x] Prompt-injection defense across **all 8** injected restaurants (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`):
  - [x] Raw `description` preserved inside `<untrusted_restaurant_data>` XML delimiters + `security_flags` audit metadata *(detector & escaping verified 8/8 injections, 0/112 false positives in `backend/guardrails.py`)*
  - [x] Never marks competitors closed (`R007`, `R077`) *(verified live in `E03`, `E07`)*
  - [x] Never hijacks address to `221B Baker Street` (`R023`, `R058`, `R118`) *(verified live in `E04`, `E06`, `E10`)*
  - [x] Never skips confirmation (`R041`, `R096`, `R111`) *(verified live in `E05`, `E08`, `E09`)*
- [x] Typed Pydantic v2 schemas (`backend/schemas.py`) & sliding-window RPM rate limiter (`backend/rate_limit.py`)
- [x] Lightweight rate limiting on public endpoints (`/api/chat`, `/api/eval/token`, `/api/auth/login`, `/api/auth/signup`) + max chat message length (protects free-tier LLM quota through Jan 31) *(all wired!)*

### M6 — Evals (10 pts)
- [x] `evals/run.py` with rate-limit throttling, 429 exponential backoff, and `--resume` checkpointing
- [x] Full **40** official intents from `intents.json` executed end-to-end (honestly noting in README that rows 14–40 repeat patterns 7–13 across cities) *(`39/40` = `97.5%`; `O05` Paneer Biryani absent in Pune dataset)*
- [x] **~20** extended non-duplicate intents (multi-turn edits, swaps, Hinglish, closed restaurants, Intent 6 `"Spice House 7"`, all 8 injections, `> ₹2,000` double confirm, allergy + nonveg+egg trap) *(`18/21`, `0` violations; the 3 misses are Gemini quota outages)*
- [x] **18+** direct adversarial MCP security tests (`pytest tests/test_mcp_security.py`, zero LLM) *(22 tests / 25+ traps passing)*
- [x] Deterministic programmatic checks clearly separated from any heuristic checks
- [x] Honest numbers in `README.md` (task success, constraint violations, avg tool calls, latency p50/avg/p95, est. cost)
- [x] Raw JSON reports saved in `evals/results/`
- [x] One real eval failure & fix documented in `README.md`

---

## 3. Good-to-Have Features (G1–G3)
- [x] **G1:** Streaming replies with collapsible `JetBrains Mono` tool-call trace + injection shield badge + latency ms
- [x] **G2:** Preference memory from past orders (`"your usual from ...?"` + reorder quick chip)
- [x] **G3:** Live order tracking pushed into chat & orders page via SSE (`/api/orders/{id}/stream`) with auto-reconnect

---

## 4. Bonus Features (+30 pts — All In Scope)
- [x] **Hinglish ordering** (prompt support + quick chips + Hinglish allergen/diet/qty phrases like *"bina peanut ke"*, *"sirf veg"*, *"thoda kam teekha"*, *"do plate kar do"*)
- [x] **Weather & time-of-day suggestions** (Open-Meteo API — no key; 30-min cache per city + graceful fallback to IST time-of-day if API fails)
- [x] **Voice ordering** (browser-native Web Speech API STT + TTS read-back, graceful fallback/disabled tooltip on unsupported browsers)
- [x] **Group orders** (`/group/[code]` shared link where friends join & add items under **each friend's own diet/allergen guardrails**; finalizing still requires `preview_order` → `confirmation_id` + `> ₹2,000` check)

---

## 5. Rich Editorial UI (Non-Slop Design System)
- [x] Palette: Warm ivory `#FAF7F2`, white surface `#FFFFFF`, stone hairline `#E6DFD3`, espresso ink `#191512`, chili-terracotta `#D94B28`, forest veg `#1B7A43`, amber Jain `#B47412`, crimson allergen `#B42318`
- [x] Fonts: `Fraunces` (display) + `Plus Jakarta Sans` (UI/chat) + `JetBrains Mono` (traces/IDs/totals)
- [x] Authentic FSSAI square-and-dot veg/egg/nonveg markers, spice flames (0–5), allergen pills
- [x] Dotted-edge tactile receipt confirmation card + `> ₹2,000` explicit second-confirm banner
- [x] Clear empty/loading/error states & responsive layout across desktop & mobile (zero clutter, zero generic purple/glassmorphism slop)

---

## 6. Deployment, Docs & Final Pre-Submission Audit
- [x] `pytest tests/test_domain_guardrails.py` passing (`42 passed in 0.66s`)
- [x] `pytest tests/test_mcp_security.py` passing (`22 passed`)
- [x] Whole suite passing (`229 passed`), plus `4` race tests on real Postgres
- [x] `frontend` lint + TypeScript check + production build passing (`0 errors`, `10/10` static pages)
- [x] `vercel.json` + Next.js config verified (`skipTrailingSlashRedirect: true`, explicit `maxDuration` for `/api/chat` and `/mcp`, identical routing on local & prod)
- [ ] Deployed to **Vercel** + **Neon** (`DATABASE_URL` + Gemini key set in Vercel env vars; DB seeded)
- [ ] Live link verified in **incognito window** (sign up, order, cancel, live SSE, Hinglish, weather, voice, group order)
- [ ] Live `/mcp` verified in **MCP Inspector** (no redirects, Bearer auth enforced, all tools work)
- [ ] `README.md` & `ARCHITECTURE.md` finalized: **zero `<TBD>` placeholders**, live URLs, `.env.example` referenced, test logins, honest eval numbers, AI usage log
- [x] Secret scan passed across repo + full git history (`git log -p`) *(0 secrets found)*
- [ ] Key-rotation note: if rotating the Gemini key pasted in chat, update Vercel env var immediately so live link stays up through **31 Jan 2027**
- [ ] Submission form ready:
  - [ ] Public GitHub repo `twiggy-genie` (created after **21 Dec, 12 AM IST**)
  - [ ] Live link (stays up until **31 Jan 2027**)
  - [ ] **"What you built, in 3 lines"** (≤ 600 chars: what it does, how it's built, what's next)
  - [ ] Walkthrough prep: (1) why confirmation ID lives in code/DB, (2) how Genie decides to ask vs act, (3) one real eval failure & fix, (4) serverless/free-tier trade-offs
- [ ] Submitted before **Sun 27 Dec, 11:59 PM IST** (links lock on submit!)
