# Buildathon submission checklist

Razorpay AI Buildathon · Track 04 — AI Finance Controller ("Tax-line matcher" / automated tax reconciliation).
Form (reopened on a rolling basis as of Dec 2026): <https://forms.gle/d9r2gvxp8cmoZhon9>

## Deliverables

| Item | Status | Value / note |
|---|---|---|
| Public GitHub repo | **Done** | <https://github.com/Anurag-S1ngh/netgross> (history scanned for secrets; `.env` never committed) |
| Live review desk | **Done** | <https://netgross-anuragsingh2313-gmailcoms-projects.vercel.app/> — synthetic seed 1, masked PANs; **WorkOS AuthKit login** (Google, Microsoft, GitHub, Apple, or email + password sign-up) |
| README with scorecard + one command | **Done** | `README.md`; `bun run eval` reproduces `docs/scorecard.md` byte-for-byte |
| Architecture | **Done** | `docs/ARCHITECTURE.md` (diagram, verifier rules, data flow) |
| What broke & how fixed | **Done** | `docs/WHAT-BROKE.md` (13 incidents with numbers) |
| Scorecard / stress / a11y evidence | **Done** | `docs/scorecard.md`, `docs/stress.md`, `docs/a11y.md`, `docs/perf.md` |
| 5-minute pitch video | **Done (auto-narrated screencast)** | <https://netgross-anuragsingh2313-gmailcoms-projects.vercel.app/netgross-pitch.mp4> · 5:01 · `docs/netgross-pitch.mp4` · script in `docs/PITCH.md` (re-record with your own voice if preferred) |
| Buildathon form | **To submit** | Use copy below; enter your own personal/college details |

## Copy for the form

### One-line pitch

NetGross proves every merchant invoice to the paisa — gross equals cash received plus TDS credit proven in 26AS / Form 168 plus open balance — and turns every unexplained rupee into an owned exception with a verified, review-first action draft.

### Short description (~90 words)

Indian B2B customers pay invoices net of TDS, so bank credits never equal invoices. From 1 April 2026 the Income-tax Act 2025 also replaced sections with four-digit payment codes and Form 168, creating a two-Act transition trap. NetGross reconciles invoice by invoice using a source-cited TDS rule table, an exact allocation solver, and an AI layer where code verifies every model proposal. It detects short deductions, TDS on GST, wrong-PAN credits, non-deposited TDS, missing certificates and regime mismatches, generates review-first drafts, and exposes four MCP tools. Held-out synthetic scorecard: 95.2% invoices closed, 100% precision, ₹0 wrongly cleared, 44/44 injections resisted.

### Longer description (~250 words)

**Problem.** A merchant raises an invoice for ₹1,18,000. The customer pays ₹1,08,000 net of ₹10,000 TDS. The bank sees ₹1,08,000; the invoice says ₹1,18,000; the TDS appears later in a tax statement. Generic settlement reconciliation matches credits to invoices. It cannot explain the gap, cannot prove TDS credit, and cannot separate recoverable money from someone else's error. The 2025 Act adds another wrinkle: Jan–Mar 2026 lives in old AIS/26AS under the 1961 Act, Apr 2026 onward lives in Form 168 with four-digit payment codes, and a March invoice paid in April lands in two regimes.

**What we built.** NetGross is built around one equation: gross invoice = cash received + TDS credit proven in statement + open balance. A versioned rule engine covers both Acts, thresholds, GST exclusion, lower-deduction certificates and no-PAN rates. An exact bounded DP allocation solver — cross-checked against a HiGHS MILP — proves which invoices a lump-sum receipt settles, net of plausible deductor conventions. An AI layer (DeepSeek V4.1 Flash) reads messy remittance emails and runs a bounded tool-loop investigator; every proposal is re-verified in code to the paisa, with verbatim quotes, two independent readings and injection defence. Results: 95.2% invoice close rate, 100% receipt-line and exception precision, ₹0 wrongly cleared, 44/44 prompt injections resisted on held-out seeds 101–110. Outage mode returns the rules-only result with ₹0 wrongly cleared. An accessible Next.js review desk — protected by WorkOS AuthKit login — turns exceptions into owner-grouped queues, waterfalls, deductor scorecards, quarter views, approval drafts and per-invoice audit trails. An MCP server exposes explain_invoice, list_exceptions, draft_followup and deductor_scorecard. Razorpay webhook verification, payment links carrying invoice numbers and Settlement Recon helpers are included.

### Tech stack

Bun, TypeScript, Next.js 16 / React 19, exact DP + HiGHS MILP (WASM), DeepSeek V4.1 Flash via OpenCode Go with committed response cache, pdf-lib/unpdf, Playwright + axe-core, MCP SDK, Vercel.

### Links to paste

- GitHub: <https://github.com/Anurag-S1ngh/netgross>
- Live demo (sign in with WorkOS AuthKit — Google/GitHub/Microsoft/Apple or email + password): <https://netgross-anuragsingh2313-gmailcoms-projects.vercel.app/>
- Video: <https://netgross-anuragsingh2313-gmailcoms-projects.vercel.app/netgross-pitch.mp4>
- Scorecard: `docs/scorecard.md` in repo

## Before submitting

- [x] Pitch video generated and hosted on the live desk (`/netgross-pitch.mp4`, 5:01, 6.6 MB).
- [ ] Confirm GitHub repo is public and visible while logged out.
- [ ] Confirm live desk opens while logged out (Vercel SSO is disabled for project `netgross`).
- [ ] Fill personal details (name, email, college, graduation year 2027–2029 if applicable, team details) — not stored in this repo.
- [ ] Submit the Google form while signed in with your preferred account.
