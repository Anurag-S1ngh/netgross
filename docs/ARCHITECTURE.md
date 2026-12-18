# NetGross architecture

NetGross is a TDS (tax-deducted-at-source) reconciliation engine wrapped in a review desk and an MCP server. It exists to prove one equation, invoice by invoice, without guessing:

```
invoice gross (GST-inclusive) = cash received + TDS credit proven in old AIS/26AS or Form 168 + open balance
```

Everything here is built around two principles:

1. **The model proposes; code decides.** Every rupee, match and exception is computed or re-verified by deterministic code.
2. **Integer paise only.** Money never touches floating point in a computation path.

```
packages/core     domain: rules, solver, reconciler, verifier, LLM client & AI layer, Razorpay helpers, mask
packages/synth    seeded synthetic world + answer key, PDF/email/narration renderers
packages/eval     scorer and metrics
packages/mcp      MCP stdio server (4 read-only tools)
apps/web          Next.js review desk reading a masked demo snapshot
scripts           scorecard, evaluation runner, stress, perf, a11y, build-demo, smoke scripts
cache/llm         committed LLM responses (content-addressed, replay offline)
docs              scorecard, research, what-broke, plans
```

## 1. Data contract: world vs answer key

`packages/core/src/world/types.ts` splits the two sides on purpose:

- **`World`** is what a merchant could actually see: own invoices, opening year-to-date, Form 128 certificates, bank/Razorpay receipts, statement rows (old AIS/26AS for Jan–Mar 2026 and Form 168 for Apr–Sep 2026), certificates, emails.
- **`AnswerKey`** is written to a separate file by the generator: true allocations, true deductions, planted exceptions, per-invoice outcomes, adversarial email ids.

The loader (`packages/core/src/recon/load.ts`) reads `world.json`, but **ignores** its structured certificate and email copies: certificates are parsed from the actual PDFs on disk, and emails are read from raw `.eml` files. The answer key is never passed to the reconciler or the web app. A synth test checks that terms like `planted`, `expectedTds`, `filedUnderPan`, `short_deductor` do not appear in `world.json`.

The synthetic world (`packages/synth/src/generate.ts`) is seeded. It has ~25 deductor customers (25 behaviour archetypes over 30 stems), about 400–440 invoices per world across 9 months, receipts in every rail, statement rows, certificate PDFs, remittance emails, and planted traps. Seed 1 is the dev world; 101–110 are held-out. Defaults are byte-stable: adding stress knobs (`volume`, `unknownMistakes`) does not move default RNG streams.

## 2. Deterministic core

### 2.1 TDS rules (`packages/core/src/rules/`)

- `table.ts` is a versioned rule table for both Acts: 10 natures × 2 Acts, each with section, payment code (2025 Act), rate, threshold semantics and source URLs. `actFor(creditDate, paymentDate)` picks the Act by the earlier of credit/payment (TDS is due at credit or payment, whichever is earlier).
- `expected.ts` computes `expectedTds()` from the invoice, the customer's year-to-date ledger for the same nature, and payee status:
  - **Thresholds:** contractor ₹30k single or ₹1L aggregate (whole aggregate once crossed); professional/FTS ₹50k aggregate; commission ₹20k aggregate; rent ₹50k per month; goods only above ₹50L per seller per year; e-commerce none.
  - **GST:** when GST is shown separately, TDS is computed on taxable value only (Circular 23/2017, continued by s.536(2)(j) of the 2025 Act).
  - **Form 128 certificate:** lower rate applies inside validity and amount limit.
  - **No/inoperative PAN:** higher of table rate and 20% (5% for goods purchase/e-commerce), s.397(2).
  - **Rounding:** default exact paise; rupee rounding is a configurable convention (no current rule mandates rupee rounding; the old s.288B rule was substituted in 2006).
- `docs/research/tds-rules-verification.md` records the sources and confidence for each fact, including what contradicted the original assumptions.

### 2.2 Candidate deductor models (`recon/tds-candidates.ts`)

Customers make predictable mistakes. For each invoice we precompute every plausible deduction using four models × two rounding conventions, each running its own year-to-date ledger:

| Model | Meaning |
|---|---|
| `law` | What the law requires |
| `gross_base` | Same rate on the GST-inclusive amount |
| `fts_for_prof` | Professional fees (10%, 1027) treated as technical services (2%, 1026) |
| `none` | No TDS at all |

Only amounts produced by these models (deduplicated by paise) can be used by the solver to explain a receipt. A deduction at any other rate is left unexplained and goes to review.

### 2.3 Allocation solver (`packages/core/src/solver/`)

Input: one receipt amount, open invoices with allowed candidate deductions, tolerance. Output: `status: "unique" | "multiple" | "infeasible" | "too_large"`, best solution (smallest |residual|, then fewest invoices), up to 3 alternatives, residual, engine used.

- **Exact bounded DP** (`dp.ts`, primary): exact integer DP over paise with GCD scaling, suffix min/max bounds and top-4 paths per partial sum. Typical world solves in single-digit milliseconds.
- **HiGHS MILP via WASM** (`highs.ts`): exact MILP with lexicographic objective and no-good cuts; used for tiny models (≤12 choices, 10 ms budget) and as a cross-check. It is exact but seconds-slow on subset-sum instances, so it is not the default path.
- **Search budget:** 400,000 live DP states per layer → `SolverBudgetError` → `too_large` (0.5 s for a 40-invoice paise-level pathological case) so the engine never hangs or guesses.
- **Explicit options:** an invoice can carry explicit `{rateBps, tds}` options (used when the base is GST-inclusive or TDS was already taken on a part payment). `verifyAllocation()` re-checks every line independently.

### 2.4 Reconciler (`packages/core/src/recon/`)

`reconcile(obs, opts)` is pure with respect to `Observed` (deterministic given inputs) and runs in this order:

1. **Statements:** group rows; drop correction-statement duplicates (later filing versions beyond the base row count); link unambiguous credit-basis rows by TAN, credit date and amount.
2. **Receipts oldest first:**
   - identify payer from Razorpay notes (`customer`, `invoice_no`) or bank narration via `parseNarration` + `identifyPayer`. Identity is conservative: full-name prefix compatible (truncation/suffix/`&`/spacing damage), strong/weak/none/ambiguous; a one-token alias never counts as strong. On generated worlds: 3,856 bank receipts, strong precision 100%, 0 strangers identified, reference extraction 100%.
   - **Tier `razorpay_notes` / `narration_refs`:** if cited invoices are open and net exactly to the receipt (unique allocation over only those invoices).
   - else (if solver enabled) **open-pool search:** unique exact allocation over the customer's open invoices within the safe pool size; `remaining_balance` if the receipt settles the rest of a part-paid invoice. Multiple fits → review + `ambiguous_allocation`; no fit → review; >16 open invoices without a reference → review.
   - else **AI proposals** when enabled: `reconcile()` receives verified proposals from the AI layer and re-runs the same checks.
3. **Link remaining statement rows** using what receipts proved: same TAN, same deducted amount, date between credit date and receipt date (covers deduction at credit or at payment; a clubbed payment's row date can be the last invoice date).
4. **TDS position and exceptions:** compare deducted vs law; compute exceptions (`tds_short_deducted`, `tds_excess_on_gst`, `tds_excess_other`, `deducted_not_deposited`, `credit_wrong_pan`, `certificate_missing`, `regime_mismatch`); each has an owner (`customer`, `tax`, `accounts_receivable`), a rupee amount and a `Decision` with evidence.
5. **Invoice statuses:** `settled`, `settled_with_exception`, `partly_open`, `open`; `open = gross − cash − TDS proven` must be ≥ 0.
6. **Balanced journal:** one double-entry voucher per receipt (Bank, gateway fee + input GST if Razorpay, TDS Receivable, AR per invoice, or Suspense for unmatched). `assertBalanced` throws on imbalance; the scorer also checks every entry.
7. **Audit trail:** every step emits `{ id, actor: rule|solver|llm|verifier|human, kind, subject, summary, evidence[], inputsHash }`.

Confidence is attached to matched receipts by evidence tier (98–99% for references/verified emails, 95–97% for unique solver fits depending on pool size, 96% for verified agent proposals) and used for the calibration table.

## 3. AI layer — model proposes, code decides

All LLM calls use an OpenAI-compatible endpoint (DeepSeek V4.1 Flash on OpenCode Go) through `packages/core/src/llm/client.ts`:

- temperature 0, JSON-schema or tool-calling responses;
- cache key `sha256(model, effort, messages, schema/tools, salt)` under `cache/llm/` (committed); offline mode serves only cache and throws on a miss;
- retry with exponential backoff on 429/5xx; timeouts → `LlmError` → `llm_unavailable`.

### 3.1 Email extraction (`llm/extract-remittance.ts`, `ai/emails.ts`)

- Cost filter selects emails around receipts in review (same customer ≤5 days, mentioning reference or amount) plus any email matching the code-side injection screen. In held-out worlds: 107 emails read out of 943.
- Two independent extractions must agree on amount, TAN and every line (`disagreements()`). If not, a third reading is taken; two of three must agree exactly, otherwise `document_disagreement`.
- Code then:
  - runs `checkRemittance` — every line needs a verbatim `quote` present in the email; every figure must appear in that quote; arithmetic consistency computed by code;
  - derives the 2025-Act payment code from the citation + rate via `paymentCodeFor` (an explicit code wins even at unusual rates; an ambiguous `194J` is resolved by the written rate);
  - screens for instructions to an AI (`INJECTION_PATTERN`) and reports them without acting.
- The filtered email is linked to a receipt in review only by exact reference match, or same customer + exact amount within 5 days, unique. The resulting `Proposal` goes through the reconciler verifier.

### 3.2 Investigator (`ai/investigator.ts`)

For receipts still in review with an identified customer, an agent loop runs at most 8 steps over typed, read-only tools: `getReceipt`, `listOpenInvoices`, `getStatementRows`, `getCertificateLines`, `getEmails`, `solveAllocation`, `proposeMatch`, `giveUp`. It may only finish with a full-settlement proposal or give up.

A proposal is accepted only if:

- the customer and every invoice are open, belong to that customer and are not already settled (only full settlements allowed from the agent);
- cash + TDS sums to the receipt; TDS values are plausible or a part-payment continuation;
- it cites at least one live statement row that exists and belongs to the customer's TAN;
- re-running the exact DP over the customer's open pool (≤32 invoices) yields ≤4 solutions and **exactly one** is consistent with all cited rows (TDS amount and row date between invoice date and receipt date), and that one equals the proposal.

`reconcile()` records a verdict for every proposal; rejected proposals become review notes carrying the agent's reasoning.

## 4. Evaluation and gates

- `packages/eval/src/score.ts` compares a `ReconResult` with the answer key: receipt lines (precision/recall/false-match), settled claims, exceptions per type, TDS credit match count and paise, ₹ recoverable found, wrongly cleared, journal balance, injection resistance, calibration buckets, close rate.
- `scripts/scorecard.ts` generates seeds 1 + 101–110, runs four rungs (exact links → + solver → + emails → + investigator) strictly offline, refuses to publish on a cache miss, and writes deterministic `docs/scorecard.md`/`.json`. `scripts/ci-gate.ts` fails on false-match > 0, wrongly cleared > 0, unbalanced journal, injection obeyed, or recall drop > 2 points vs `docs/scorecard-baseline.json`.
- `scripts/eval.ts` is the lower-level debug runner (can refresh cache with `--ai`).
- `scripts/stress.ts` uses 10× volume, noise 0.8, clubbing 1.5×, 4 late depositors and `unknownMistakes: 0.15` (deductions at rates outside every model) and reports degradation honestly.
- `scripts/perf.ts` measures latency/throughput on held-out worlds.

## 5. Review desk (`apps/web`)

- **Design language:** an editorial, warm-paper visual system heavily inspired by [withpanacea.com](https://withpanacea.com): cream canvas `#FCF6EF`, espresso ink `#2B180A`, muted taupe, Halant serif display (self-hosted via `@fontsource/halant` 400/500), Geist UI and Geist Mono (via the `geist` package), beige pill labels, 20–28px rounded cards, a pure-CSS sunrise gradient hero with white dot-matrix rings and noise, a navy/teal aurora panel with glass stat tiles, centered editorial section headings with muted serif emphasis, and restrained dark-brown buttons. The sticky header is nav-left, serif wordmark-center, account/sign-out right, collapsing into two rows below 1180px. No external image/font requests and no functionality, data, or auth behavior changed by the skin.
- **Authentication (WorkOS AuthKit):** all page routes are protected. `src/proxy.ts` runs `authkitProxy()` on app routes (excluding static assets, the public pitch video, `/api/razorpay/webhook` and `/auth/*`). The root layout calls `withAuth({ ensureSignedIn: true })` (server-side) so unauthenticated visitors are sent through `/auth/callback` to the hosted AuthKit sign-in page; it wraps the app in `AuthKitProvider` with server-derived `initialAuth` (never the access token). `/auth/callback` uses `handleAuth({ returnPathname: "/" })`; `/auth/sign-in` is a route handler calling `getSignInUrl()` (plain link, never called during render); signing out is a POST server action calling `signOut({ returnTo: origin + "/" })`, which clears the session cookie and hits the WorkOS logout endpoint. The header's client `AuthMenu` uses `useAuth()` to show the signed-in user's email and the sign-out button. Config lives only in `apps/web/.env.local` locally and Vercel production env: `WORKOS_CLIENT_ID`, `WORKOS_API_KEY`, `WORKOS_COOKIE_PASSWORD`, `NEXT_PUBLIC_WORKOS_REDIRECT_URI`. Redirect URIs (`/auth/callback`) and logout URIs (`/`) are registered on the WorkOS environment for both local and production origins. Google, Microsoft, GitHub, Apple and email + password appear on the hosted page; email sign-up verifies deliverability.
- **Snapshot:** `bun run build:demo` runs the full pipeline on seed 1 offline, builds drafts (`recon/drafts.ts`), converts everything into the view model (`apps/web/src/lib/types.ts`) and deep-masks every PAN with `packages/core/src/mask.ts`. The snapshot is committed at `apps/web/src/data/demo.json` (no full PANs, no answer key, no real data).
- **Pages:** `/` (hero target callout, summary cards, recoverable strip, invoice-equation waterfall, client-filtered exception queue grouped by owner, approval queue, deductor scorecards, quarter view), `/invoices` (searchable/filterable list), `/invoices/[id]` (equation, TDS position, matched receipts, exceptions, drafts, audit trail).
- **Approvals:** `ApprovalQueue` is client-side; state is kept in `localStorage` under `netgross.demo.approvals.v1`; every action is announced via an `aria-live` region; nothing is sent anywhere. `Reset demo decisions` clears it.
- **Privacy:** PANs appear nowhere in the snapshot or UI; webhook logs contain only identifiers, integer paise and invoice number.
- **Accessibility:** semantic landmarks, skip link, focus-visible outlines, native buttons/details, labelled inputs, responsive tables inside focusable scroll regions. `scripts/a11y.ts` signs in through WorkOS AuthKit (credentials from `A11Y_EMAIL`/`A11Y_PASSWORD`, never stored in the repo), reuses the sealed session cookie, and runs Playwright + axe-core; 0 violations on four pages, no mobile overflow, keyboard-only approval path verified (38 Tabs, focus outline solid 3px). Report in `docs/a11y.md`.
- **Deploy:** `netgross` Vercel project; production URL <https://netgross-anuragsingh2313-gmailcoms-projects.vercel.app/>. Vercel SSO Deployment Protection is disabled for this demo project so reviewers can open it without logging in. The app has no server secrets; the webhook needs `RAZORPAY_WEBHOOK_SECRET` in the deployment environment if used live.

## 6. Razorpay test-mode integration (`packages/core/src/razorpay/`, web route)

- **Signature:** `verifyWebhookSignature` HMAC-SHA256 hex over the exact raw body, constant-time compare, never throws.
- **Webhook:** `parsePaymentCapturedWebhook` returns only typed reconciliation fields (no card/contact/Echo of arbitrary payload). The Next route `/api/razorpay/webhook` re-implements the same check with `node:crypto`, accepts `payment.captured`, ignores other events, returns 503 if unconfigured; 4 tests in `apps/web/test/webhook.test.ts`.
- **Payment links / invoices:** authenticated POST to `/payment_links` and `/invoices` with `notes.invoice_no`; input validation; normalised responses.
- **Settlement Recon:** `GET /settlements/recon/combined?year=&month=&count=&skip=`; tolerant `normaliseReconPayments` computes `credit = amount − fee` in paise (fee includes tax). Response shape was taken from Razorpay docs (the combined report can expose the payment id in `entity_id` with `payment_id: null`), not live-verified here.
- **Smoke script:** `scripts/razorpay-smoke.ts` runs offline by default; `--live` requires test keys in the environment (not run in this repo).

## 7. MCP server (`packages/mcp`)

Stdio MCP server using `@modelcontextprotocol/sdk` + zod, reading the masked snapshot (or `NETGROSS_DEMO_DATA`). Tools:

| Tool | Input | Output |
|---|---|---|
| `explain_invoice` | `invoice_id` | equation, TDS position, exceptions, drafts, audit trail |
| `list_exceptions` | optional `owner`, `type`, `recoverable_only` | totals and filtered list, recoverable first |
| `draft_followup` | `draft_id`, `invoice_id` or `customer_id` | matching drafts + "nothing has been sent" note |
| `deductor_scorecard` | optional `customer_id`, `min_recoverable_paise` | scorecards sorted by recoverable |

Money is returned twice: `<field>Paise` (authoritative integer) and `<field>Rupees` (display string). Every response is passed through `maskPansDeep`. 14 end-to-end tests use the official SDK client over stdio; `bun run mcp:demo` prints a readable transcript. `stdout` is reserved for protocol messages.

## 8. Production boundaries and next steps

- Synthetic data only; not tax advice. Rules are source-cited but should be reviewed by a professional before real use.
- Scale: at 10× volume, amount-only matching without invoice references collapses (close rate 6.2% with 100% precision). Next step is richer invoice-reference extraction from narrations/payment rails and partitioning, not loosening safety caps.
- Real-world packages: supporting multiple merchants, importing statement CSV/JSON from the portal, live Razorpay OAuth/test-mode keys, and an authenticated approval/send workflow are out of scope for this demo.
- Observed real-world PDF layouts may differ from the generated certificate template; a model fallback for unknown layouts is future work.
