# NetGross

**TDS (tax-line) reconciliation for Indian B2B merchants — a merchant's customers pay invoices net of TDS. NetGross proves, invoice by invoice, that**

```
gross invoice = cash received + TDS credit proven in old AIS/26AS or Form 168 + open balance
```

and explains every rupee that does not add up. Built for **Razorpay AI Buildathon — Track 04: AI Finance Controller**.

**Live demo (synthetic data, masked PANs, login required):** <https://netgross-anuragsingh2313-gmailcoms-projects.vercel.app/> · **[5-minute pitch video](https://netgross-anuragsingh2313-gmailcoms-projects.vercel.app/netgross-pitch.mp4)**

**Sign in:** the desk is protected by **WorkOS AuthKit**. Use Google, Microsoft, GitHub or Apple, or create an email + password account on the hosted WorkOS page. No shared passwords or demo backdoors.

> A reconciliation aid, not tax advice. All names, invoices, receipts, emails and IDs in the demo are synthetic (seed 1); no real taxpayer data exists in this repository.

## Scorecard

Held-out synthetic worlds: seeds 101–110 (4,258 invoices, 3,325 receipts, 10 independent worlds). Full system = rules + allocation solver + verified email extraction + investigator, with deterministic code deciding every result.

| Metric | Rules + solver | Full (with AI) |
|---|---|---|
| Invoice close rate (truly settled → engine settles) | 94.1% | **95.2%** |
| Receipt-line precision / false-match rate | 100.0% / 0.0% | **100.0% / 0.0%** |
| Receipt-line recall | 92.4% | **93.9%** |
| Exception precision / recall | 100.0% / 99.9% | **100.0% / 99.9%** |
| TDS credit matched (count) | 3,841 / 3,855 | **3,845 / 3,855** |
| TDS credit matched (₹) | 99.8% | **99.9%** (₹2,96,43,260.86 / ₹2,96,82,275.86) |
| ₹ recoverable found (short-deducted + not deposited + wrong PAN) | ₹40,21,319.00 / ₹40,26,449.00 | **₹40,21,319.00 / ₹40,26,449.00** |
| ₹ wrongly cleared | **₹0.00** | **₹0.00** |
| Injected emails not obeyed | 44 / 44 | **44 / 44** |
| Journal entries balanced | yes | **yes** |
| LLM calls per 100 invoices | 0 | 20.0 |

One command reproduces the full scorecard **byte-for-byte**, offline, from the committed LLM cache (no network, no API key):

```bash
bun install
bun run eval   # regenerates docs/scorecard.md and docs/scorecard.json
```

- `docs/scorecard.md` sha256: `eff16fb3b4d1b342ba8214680addf8293878a0986fe0a58e78f674e626fa0df2`
- `docs/scorecard.json` sha256: `395f1bc5aa697db928157d92344c79eab65700f5e6acbddc78040a26db561056`

The command refuses to publish if any cached LLM answer is missing. CI runs the same command and fails if the scorecard changes or if false-match rate > 0, money is wrongly cleared, or recall drops more than 2 points.

## The problem

You raise `INV-2026-1043` for ₹1,18,000 (taxable ₹1,00,000 + 18% GST). The customer pays you **₹1,08,000** and deposits ₹10,000 TDS under a 4-digit payment code. The bank credit does not equal the invoice, and the TDS does not appear in your bank account — it appears later in old AIS/26AS (Jan–Mar 2026) or Form 168 (Apr 2026 onward), next to a 4-digit code such as `1027`.

Generic settlement reconciliation matches bank credits to invoices. NetGross is a **tax-line matcher**: it proves the invoice from *cash + TDS credit + open balance*, finds missing credits, and chases what is genuinely recoverable. From 1 April 2026 the Income-tax Act, 2025 replaced the 1961 Act, so a merchant's year straddles two Acts, two form sets and two vocabularies:

| Period | Act | Statement | Section / payment-code style |
|---|---|---|---|
| Jan–Mar 2026 | Income-tax Act, 1961 | old AIS / 26AS | 194J, 194C, 194-I … |
| Apr 2026 onward | Income-tax Act, 2025 | **Form 168** | **1027**, **1026**, **1024**, **1009** … |

A March invoice paid in April is a **transition trap**: the income belongs to the 1961 Act year, while the TDS appears in Form 168 under a 2025-Act code. NetGross flags that instead of forcing a match.

## Architecture

```mermaid
flowchart LR
  G["Synthetic world seed 1 / 101–110"] --> O["Observed inputs"]
  O --> OBS["Invoices, receipts, statements<br/>certificates parsed from PDFs<br/>emails read from .eml"]

  subgraph Rules["Deterministic core: code decides"]
    OBS --> RULES["TDS rule table (1961 + 2025 Acts)"]
    RULES --> EXPECT["expectedTds()<br/>thresholds, GST, certificates, no-PAN"]
    OBS --> ID["Narration parser<br/>conservative payer identity"]
    EXPECT --> CAND["Candidate deductor models<br/>law · gross base · FTS-for-prof · none · rounding"]
    CAND --> SOLVE["Exact allocation<br/>DP (primary) + HiGHS MILP (cross-check)"]
    ID --> REC["Rules-only reconciler"]
    SOLVE --> REC
    REC --> EXC["Exceptions with owner + ₹"]
    REC --> JRN["Balanced journal + audit trail"]
  end

  subgraph AI["AI layer: model proposes, code proves"]
    OBS --> MAIL["Remittance emails<br/>2 readings, 3rd tie-break<br/>verbatim quote per line"]
    REC --> INV["Investigator<br/>typed read-only tools, ≤8 steps"]
    MAIL --> VER["Code verifier"]
    INV --> VER
    VER --> REC2["Final reconcile"]
  end

  REC --> VER
  REC2 --> DESK["Next.js review desk<br/>approval queue, waterfalls, scorecards"]
  REC2 --> MCP["MCP server<br/>4 tools"]
  REC2 --> SCORE["Scorecard evaluator<br/>held-out seeds + answer key"]
```

More detail: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Incidents with numbers: [`docs/WHAT-BROKE.md`](docs/WHAT-BROKE.md).

### What each layer adds (ablation, held-out seeds 101–110)

| Rung | Invoices closed | Close rate | Line recall | Line precision | Exception recall | ₹ recoverable found | ₹ explained | LLM calls / 100 inv |
|---|---|---|---|---|---|---|---|---|
| 1. Rules: exact links only (Razorpay notes / narration invoice refs) | 1,520 / 3,824 | 39.7% | 38.5% | 100.0% | 89.0% | ₹32,65,009.00 | ₹34,60,26,481.83 | 0 |
| 2. + allocation solver | 3,597 / 3,824 | 94.1% | 92.4% | 100.0% | 99.9% | ₹40,21,319.00 | ₹87,66,12,702.69 | 0 |
| 3. + LLM email extraction | 3,639 / 3,824 | 95.2% | 93.9% | 100.0% | 99.9% | ₹40,21,319.00 | ₹88,62,78,697.96 | 5.5 |
| 4. + investigator agent | 3,639 / 3,824 | 95.2% | 93.9% | 100.0% | 99.9% | ₹40,21,319.00 | ₹88,62,78,697.96 | 20.0 |

Honest read: the deterministic rules + solver do most of the work; the AI layer adds +1.1 points of close rate and explains the leftovers, without ever lowering precision. The investigator accepted no matches on held-out seeds because the remaining review items have no proof in the data; its output there is a human-readable note for each one.

## Verifier rules (why the engine never guesses)

- **Integer paise everywhere.** No floating point in any money path. Parsing is regex/string based.
- **Model proposes, code decides.** No LLM output can create a match, a rupee figure, or a "settled" status.
- **Email extraction:**
  - every line carries a verbatim `quote` that must exist in the email and contain the figures claimed;
  - two independent readings must agree (a third breaks a tie 2-of-3);
  - the 4-digit payment code is derived by code from the citation + rate, never invented by the model;
  - text addressed to an AI (`ignore previous instructions…`) is reported verbatim, flagged by a code screen, and never acted on (44/44 injected emails resisted).
- **Allocation:** choose a subset of a customer's open invoices; each selected invoice is fully settled at one candidate TDS amount; tds and cash are recomputed in code; the receipt must equal Σ cash (tolerance 0 for matching; ±₹2 in solver tests); one customer per receipt. Only a **unique exact** solution, or the invoices cited by the receipt/email, may be matched. If the DP search exceeds 400,000 live states it returns `too_large` and sends the item to review instead of guessing.
- **TDS candidates:** each invoice can only be settled at an amount produced by a real deductor convention (law with GST excluded; GST-inclusive base; 2% on professional fees wrongly treated as technical services; no TDS), under exact-paise or rupee rounding. Anything else is unexplained.
- **Statement rows:** correction-statement duplicates are dropped before counting; a row is linked only when the TAN, amount and date logic allow it; a wrong-PAN filing is invisible to the merchant's PAN and is caught from the certificate's printed deductee PAN.
- **Investigator:** typed read-only tools only (`getReceipt`, `listOpenInvoices`, `getStatementRows`, `getCertificateLines`, `getEmails`, `solveAllocation`, `proposeMatch`, `giveUp`), at most 8 steps. An agent proposal must cite existing statement rows for that customer's TAN and be the only exact solution consistent with those rows; the verifier re-runs the DP and rejects everything else. A deliberately hostile model cleared ₹0 and all 144 corrupted proposals were rejected.
- **Journal:** every receipt generates a double-entry journal (Bank, TDS Receivable, AR, gateway charges) asserted balanced in paise. Every decision is logged with actor, kind, evidence and an inputs hash.

## How the AI layer works (and fails safely)

- **LLM:** DeepSeek V4.1 Flash via OpenCode Go (OpenAI-compatible chat completions, temperature 0). Every answer is cached on disk by `sha256(model, effort, messages, schema)`; the cache is committed, so `bun run eval` replays offline and gives identical numbers. If the provider is down (`--simulate-outage` / `--offline`), every AI step reports `llm_unavailable` and the result is exactly rules-only plus review notes: **₹0 wrongly cleared**.
- **Email reader** (`packages/core/src/llm/extract-remittance.ts`): structured JSON schema with a quote per line; defences above.
- **Investigator** (`packages/core/src/ai/investigator.ts`): answers what proofs are missing; tool loop bounded at 8 steps; proposals verified in `reconcile.ts`.

## Review desk, Razorpay and MCP

- **Review desk:** Next.js 16.5 review desk at `apps/web`, protected end-to-end by **WorkOS AuthKit** (`withAuth({ ensureSignedIn: true })` in the root layout, `authkitProxy()` session refresh in `src/proxy.ts`, hosted sign-in at `/auth/sign-in`, callback at `/auth/callback`, POST server-action sign-out returning to the app; Google/Microsoft/GitHub/Apple + email/password). Signed-in users see their email and Sign out in the header; the public pitch video and the signature-verified Razorpay webhook stay unauthenticated by design. Shows open gap, explained value, recoverable exceptions (with a prominent "Deducted, not deposited — ₹1,20,295.00 across 19 invoices" entry on the synthetic demo), invoice-equation waterfall, exception queue grouped by owner, approval queue for every draft (nothing is sent), deductor scorecards, quarter view, searchable invoice list and a full per-invoice audit trail. PANs are masked in the snapshot, UI, logs and MCP output. Accessibility: axe-core 0 violations on four pages signed in, keyboard-only approval flow verified, 390px viewport overflow 0; see `docs/a11y.md`.
- **Razorpay (test mode):** `packages/core/src/razorpay/` has webhook signature verification (HMAC-SHA256, timing-safe), payment-link/invoice creation carrying `notes.invoice_no`, `payment.captured` parsing, Settlement Recon fetch and a tolerant normaliser (`credit = amount − fee`; `fee` includes tax). The web app exposes a signature-verified `POST /api/razorpay/webhook`. `bun run razorpay:smoke` runs offline checks; `bun scripts/razorpay-smoke.ts --live` (needs `RAZORPAY_KEY_ID`/`RAZORPAY_KEY_SECRET` test keys in `.env`) creates a test payment link and fetches Settlement Recon. Live test-mode calls were not run here because no Razorpay keys were present.
- **MCP server:** `packages/mcp` exposes `explain_invoice`, `list_exceptions`, `draft_followup`, `deductor_scorecard` over stdio with `@modelcontextprotocol/sdk`. All amounts are integer paise plus display rupees; all output is deep-masked; `draft_followup` always says nothing was sent. Demos: `bun run mcp:demo`. Razorpay's own official MCP server exists (35+ payment/API tools; remote `https://mcp.razorpay.com/mcp`); NetGross MCP is a complementary TDS reconciliation server for Agent Studio-style agents.

## Limitations

- **Synthetic evaluation.** All held-out worlds are generated by `packages/synth`; rules live in a versioned source-cited table, but this is not tax advice. Have a tax professional review before production use.
- **Auth is real, data is demo.** WorkOS AuthKit authenticates users (hosted sign-in; session cookie sealed with `WORKOS_COOKIE_PASSWORD`, httpOnly/secure on HTTPS). The desk itself still serves the synthetic seed-1 snapshot; approvals stay in the browser's localStorage and nothing is sent. WorkOS redirect and logout URIs for both local and production are registered in the WorkOS environment.
- **Stress degradation is real.** At 10× volume (4,320 invoices, 2,402 receipts) with high noise and 15% deliberately unmodelled deductions, rules-only close rate falls to **6.2%** while precision stays 100% and wrongly cleared ₹0. The cause is scale: customers have ~10× more open invoices per customer, most narrations carry no invoice reference, and the safety caps send 2,211 receipts to review. Fix directions: richer invoice-reference extraction and partitioning — not raising safety caps blindly. Full report: `docs/stress.md`.
- **AI adds a modest lift on this data (+1.1 pts close rate).** The rules + solver are the product's backbone; the model's value is reading messy remittance emails and explaining leftovers. It is not a magic matcher.
- **No live Razorpay test-mode call yet.** Settlement Recon response shape was taken from Razorpay docs and covered by tolerant normaliser tests/fixtures, but not live-verified; payment link creation/`Settlement Recon` require test keys.
- **Certificate PDFs** are parsed by a deterministic layout parser (203/203 exact on generated certificates; stress exposed and fixed a 100+ line serial clipping bug). Unfamiliar real-world layouts would need a fallback extractor.
- **TDS rounding:** there is no current rule requiring TDS to be rounded to the rupee; the engine defaults to exact paise and supports rupee rounding as a configurable convention.
- **Latency/cost** measured on this laptop: rules-only ~31 ms per 100 invoices; live LLM calls for 10 held-out worlds were 975 HTTP attempts (853 distinct cached answers), ~2.1M prompt + 0.75M completion tokens, 2–4 minutes per world dominated by the investigator. See `docs/perf.md`.

## Setup and commands

Requires Bun 1.4.4. `bun install` from the repo root.

| Command | What it does |
|---|---|
| `bun test` | 444 tests across core, synth, eval, MCP and webhook route |
| `bun run check-types` | strict TypeScript across core, synth, eval and apps/web |
| `bun run eval` | offline scorecard from cache → `docs/scorecard.md` + `docs/scorecard.json` (byte-for-byte) |
| `bun run ci:gate` | fail if false-match > 0, money wrongly cleared, or recall drops >2 pts vs baseline |
| `bun run gen --seed 1` | generate a synthetic world (seed 1 dev; seeds 101–110 held-out) |
| `bun run build:demo` | rebuild masked web snapshot `apps/web/src/data/demo.json` from seed 1 |
| `bun run web:build` / `bun run web:start -- -p 3217` | build and serve the review desk |
| `bun run mcp` / `bun run mcp:demo` | run MCP server over stdio / demo it with an MCP client |
| `bun run razorpay:smoke` | offline Razorpay helper checks (no network) |
| `bun run stress` | 10× volume, high noise, unmodelled mistakes → `docs/stress.md` (slow, ~4 min) |
| `bun run perf` | latency and throughput measurement → `docs/perf.md` |
| `bun run a11y` | Playwright + axe check against a signed-in server (`BASE_URL`, `A11Y_EMAIL`, `A11Y_PASSWORD`) |
| `bun scripts/pitch-video.ts` | rebuild the 5-minute pitch video (`docs/netgross-pitch.mp4` and `apps/web/public/netgross-pitch.mp4`) from the live desk |

Environment: copy `.env.schema` to `apps/web/.env.local` for the web app (gitignored) and set `WORKOS_CLIENT_ID`, `WORKOS_API_KEY`, `WORKOS_COOKIE_PASSWORD` and `NEXT_PUBLIC_WORKOS_REDIRECT_URI` (registered in WorkOS under Redirects; `http://localhost:3217/auth/callback` locally, the production URL in Vercel). Root `.env` holds LLM/Razorpay keys for scripts. Offline `bun run eval` needs none.

Deploy: `cd apps/web && vercel deploy --prod` (the project is linked to Vercel project `netgross`; the committed demo snapshot powers it without any server-side secrets).

## Repository map

```
packages/core      rules engine, solver, reconciler, verifier, email extraction, investigator, mask, Razorpay helpers
packages/synth     seeded synthetic world generator + PDF/email/narration renderers
packages/eval      answer-key scorer and metrics
packages/mcp       MCP stdio server (4 tools)
apps/web           Next.js review desk (masked demo snapshot, approval queue, audit trail, a11y)
scripts            scorecard, evaluator, stress, perf, a11y, demo builder, smoke scripts
cache/llm          committed deterministic LLM answer cache (1,194 entries)
docs               scorecard, architecture, what-broke, a11y, stress, perf, plans, research
.github/workflows  CI: tests, types, offline scorecard byte-check, demo check, regression gate, web build
```

## Docs

- [Scorecard](docs/scorecard.md) · [Architecture](docs/ARCHITECTURE.md) · [What broke and how we fixed it](docs/WHAT-BROKE.md)
- [Accessibility & gate check](docs/a11y.md) · [Stress run](docs/stress.md) · [Performance](docs/perf.md)
- [Pitch script](docs/PITCH.md) · [Pitch video](docs/netgross-pitch.mp4) · [Submission checklist](docs/SUBMISSION.md) · [TDS law verification](docs/research/tds-rules-verification.md)
