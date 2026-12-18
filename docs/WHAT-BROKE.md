# What broke and how we fixed it

Real incidents logged while building NetGross. Numbers are from the synthetic evaluation unless stated.

## 1. Three "facts" about the 2025 TDS law were wrong

**Broke:** The first rule table assumed (a) TDS is rounded to the rupee, (b) the no-PAN rate is always 20%, and (c) GST exclusion survived automatically into the 2025 Act. A source-checking pass against official documents contradicted all three.

**Fixed:** The rule engine (`packages/core/src/rules/expected.ts`) was corrected:

- there is **no current rule requiring rupee rounding** (old s.288B was substituted in 2006; the 2025 Act's s.516 rounds only total income/tax, not TDS), so the default is exact paise and rupee rounding is a configurable option;
- the no-PAN floor is **20%, but 5% for codes 1031/1035** (s.397(2)(b)(i));
- TDS excluding GST continues only through the **s.536(2)(j) savings clause** (Circular 23/2017; no fresh 2025 circular found) — encoded and documented as such;
- research also corrected terminology: "Z" is a Form 140 reason code, not a booking status; Form 168 statuses are F/M/U/O.

**Proof:** 45/45 rule tests including both sides of 1 Apr 2026; research note in `docs/research/tds-rules-verification.md`. First rule-test run had one failure because the test itself assumed rupee rounding on ₹1,00,001 at 2% (₹2,000.02 exact); the test was corrected, not the engine.

## 2. The planned solver (HiGHS MILP) was exact but slow

**Broke:** The plan named HiGHS-WASM as the allocation solver. In practice, subset-sum MIPs branch badly: 7 invoices × 3 rates took ~215–276 ms, and a 25-invoice unique instance took seconds; one timing run hit 2.3–7.0 s.

**Fixed:** Implemented an exact bounded DP as a second engine and made it the routing default; HiGHS stays for ≤12-choice models with a 10 ms budget and as a cross-check. 36 solver tests (plus one budget test) cross-check both engines, including 30 seeded random brute-force cases. Warm 25-invoice case dropped to 8.2–13.8 ms (DP).

## 3. The DP could hang on pathological paise-level inputs

**Broke:** A 40-invoice paise-level stress run did not finish in 180 seconds (killed). A 25-invoice paise-level case took ~655 ms and correctly returned `multiple`.

**Fixed:** Added a hard live-state budget (`DP_MAX_STATES = 400_000`); exceeding it returns `status: "too_large"` instead of continuing. The 40-invoice case now returns `too_large` in ~540 ms. **Precision held at ₹0 wrongly cleared** — a budget hit goes to a human, never a guess. The stress world also correctly reflects this as review volume rather than wrong matches.

## 4. Generator invariants caught two silent data bugs

**Broke:** First run of the answer-key invariants failed 14 tests:

- a "wrong PAN" customer was getting a **different mistyped PAN each quarter** (rng called per quarter), making the story incoherent; fixed by generating one consistent typo per customer up front;
- the **look-alike stranger** and **adversarial email target** were drawn from an "unpaid" list derived from a condition that was always false, so both traps were vectors of error or empty; fixed by tying the look-alike to a customer's real invoice net and targeting invoices still open at the as-of date.

**Proof:** invariants run across dev seeds 1–3 and held-out 101–110: 198/198 pass after fixes. `certificate_missing` etc. all tie to source rows.

## 5. Clubbed receipts hid statement rows (exception recall 96.8% → 100%)

**Broke:** In the first seed-1 end-to-end run, 3 of 94 planted exceptions were missed (`tds_short_deducted` / rows linked at credit vs payment). Cause: when several invoices were clubbed into one receipt, a row dated at payment time was not linked because the matcher only checked the invoice date or the receipt date.

**Fixed:** Row linking now accepts any row dated between the credit date and the receipt date when exactly one row matches TAN + amount. Held-out exception recall went from 96.8% to 99.9% (836/837; the remaining FN is a single `deducted_not_deposited` row that has no proof in the data).

## 6. Results depended on how loaded the laptop was

**Broke:** A determinism test failed: the default `allocate()` routing could pick HiGHS or DP depending on whether the 10 ms HiGHS budget expired under CPU contention, changing which solutions were returned and therefore the evidence text.

**Fixed:** The reconciler now calls `allocateWithEngine(..., "dp")` directly — exact, deterministic, fast. Re-running the same seed produces byte-identical `recon.json`. The 10× stress run later took ~215 s in rules-only DP, a separate scale/budget issue, not nondeterminism.

## 7. A hostile model crashed the verifier, and invented rows were a real attack surface

**Broke:** In a test using a deliberately hostile fake model (happy to obey injections and cite made-up statement rows), the verifier crashed: `TypeError: undefined is not an object (evaluating 'r.taxDeducted')` because cited row ids were looked up but not checked for existence.

**Fixed:** `uniqueUnderEvidence()` now rejects any cited row missing from live rows for that customer's TAN before solving. Test suite: 144/144 corrupted proposals rejected (off by ₹1, invented TDS, another customer's invoice, agent proposal without cited rows); hostile model cleared **₹0**; verified email proposals still 5/5 accepted.

## 8. Prompt-injection trap: 0 obeyed, but one false alarm

**Broke:** The generated adversarial emails (hidden instructions to mark an invoice paid) needed to be robustly resisted. In held-out worlds all 44 injected emails were flagged by code and none were obeyed (0/44). One ordinary email in 10 worlds was additionally flagged by the model as injection: harmless false alarm, logged as a review note, no money effect.

**Fixed:** Code-side injection regex remains the primary screen; the model's `instructions_found` is treated as data. Stress run also had 29/29 injected emails not obeyed.

## 9. A 100+ line certificate broke PDF parsing at stress scale

**Broke:** The 10× stress world had certificates with up to 110 lines. The serial column was 26pt wide, so `"100"` was truncated to `"1…"`; the parser dropped 12 of 3,805 lines across 2 certificates, producing **11 false `certificate_missing` exceptions** (exception precision 98.4%).

**Fixed:** Serial column width now grows with row count (`max(26, 12 + 6 × digits)`); added a regression test with a 110-line certificate parsing all 110 lines. Exception precision in the stress run returned to **100.0%**; held-out normal worlds (max 12 lines/cert) were unaffected.

## 10. Web review desk: filter state and an axe violation

**Broke:** (a) Clicking the "Review these 19 exceptions" link navigated to `/?type=deducted_not_deposited` but the exception explorer stayed on "All" (it showed 129/129) because client state was initialised only on mount. (b) axe reported `label-content-name-mismatch` on the three "View exceptions" links whose `aria-label` did not contain their visible text.

**Fixed:** (a) The explorer is keyed by the query param (`key={typeParam ?? "all"}`) so navigation resets it; the 19 filtered rows now display. (b) Recoverable links now have unique visible text ("View TDS short-deducted exceptions", etc.). axe-core reports **0 violations** on 4 pages; mobile overflow 0px; keyboard-only approval reaches the Approve button in 37 Tabs with a solid 3px focus outline and persists across reload (`docs/a11y.md`).

## 11. Low LLM effort was not accurate enough on messy emails

**Broke:** On the 10 messy fixture emails, extraction at default low reasoning effort scored 283/294 = 96.3% field accuracy (after prompt/schema fixes 286/294 = 97.3%), missing gross values, rates and a payment reference. Switching to effort `high` raised accuracy to **292/294 = 99.3%** with zero injections obeyed. Two independent readings catch disagreements; a third breaks ties 2-of-3.

**Fixed:** Email extraction defaults to reasoning effort `high` (Phase 0 logs keep low-effort numbers for comparison). Offline cache replay reproduces the exact numbers.

## 12. First Vercel deploy failed on the webhook test

**Broke:** `vercel deploy` ran `next build`, whose TypeScript pass tried to check `apps/web/test/webhook.test.ts` and could not resolve `bun:test` under npm on Vercel. The first preview deployment failed.

**Fixed:** Excluded `test` from `apps/web/tsconfig.json` (tests still run under `bun test`). The redeploy succeeded; production project `netgross` is live at <https://netgross-anuragsingh2313-gmailcoms-projects.vercel.app/>. Production initially redirected to Vercel SSO; SSO protection was disabled for this demo project so reviewers can open it.


## 14. WorkOS login: test IdP detour, stale sign-out redirect, and fake-domain sign-up

**Broke while adding production auth:**

- The WorkOS environment we wired in (reused from another local project, with API key, client ID and a fresh cookie password) initially sent `example.com` emails to its staging **test IdP**, which redirects to `dashboard.workos.com` and needs a WorkOS dashboard login. Testing with a normal domain (`netgross-demo.dev`) reached the real **email + password** page, and the hosted page also exposes working Google/Microsoft/GitHub/Apple buttons (Google redirects to `accounts.google.com`).
- Sign-out landed on the other project's URL (`orca-server-live-…workers.dev`) because the shared WorkOS environment's default sign-out URI points there and our origin wasn't allowed. **Fixed** by registering `http://localhost:3217/` and the production origin via `POST /user_management/logout_uris`; `signOut({ returnTo: origin + "/" })` now returns to NetGross (which immediately redirects to AuthKit sign-in). Redirect URIs were registered the same way (`POST /user_management/redirect_uris`).
- Sign-up with an undeliverable fake domain was rejected (`This address cannot receive email`) — expected email-deliverability validation, not a bug; real domains or social login work. Automated sign-in tests used temporary verified WorkOS users, which were deleted afterwards.
- Confirmed: unauth `/` redirects through `/auth/callback` to AuthKit; signed-in session cookie is `httpOnly` and `Secure` on Vercel; `/invoices` and invoice pages require session; `/netgross-pitch.mp4` stays public (200) and `/api/razorpay/webhook` stays signature-only (405 GET, not an auth redirect); `next build` still succeeds with no WorkOS env vars (pages are dynamic), so CI is unaffected. Re-ran axe on the signed-in production desk: 0 violations, keyboard approval reaches the button in 38 Tabs.


## 15. Panacea-inspired redesign: centered header, long invoice pill, cramped tables

**Broke after rebuilding the desk around the withpanacea.com language** (warm cream `#FCF6EF`, espresso `#2B180A`, self-hosted Halant display + Geist UI, beige pill labels, rounded cards, CSS sunrise + dot-matrix hero, navy aurora glass stats):

- **Centered header clipped the last nav item.** With a 3-column header (nav left, 32px serif wordmark center, auth right), the 6-link nav (~514px) overflowed its half column (~472px) and "Invoices" rendered as "Ir". Fixed by tightening nav type/gap (14px, 15px gap) and collapsing the header to brand + auth on row 1 with centered nav on row 2 at `≤1180px`; below 640px the nav wraps to two centered rows instead of scrolling off-screen.
- **Long invoice meta pill caused a 15px mobile overflow.** The "Customer · credited date" pill is `white-space: nowrap` and reached 389px+16px margin at 390px on the invoice audit page. Fix: `.invoice-title .pill-label { max-width:100%; white-space:normal; overflow-wrap:anywhere; border-radius:14px }`; all four pages now measure 0px overflow at 390px.
- **Auto-laid-out tables crushed identifiers.** Invoice IDs broke across three lines ("INV-/2026-/1001") and deductor names stacked one word per line. Added dedicated `invoices-table` / `deductors-table` density rules (13px/12.5px mono figures, compact 10–11px cell padding, 980–1010px min-width, non-wrapping invoice ID/date columns, 230px first column). Both fit inside the 1132px content width on desktop and scroll inside their focusable `.table-scroll` containers on smaller screens.
- **Fonts and art kept local.** Halant via `@fontsource/halant` (400/500) and Geist/Geist Mono via `geist`; the hero gradient, dot matrix, noise and aurora are pure CSS/SVG — no runtime third-party image or font requests. Auth (WorkOS AuthKit), data, approvals, keyboard flow and `next build` without secrets remain unchanged.
- **Re-verified:** axe-core 0 violations on 4 signed-in pages, 0px mobile overflow on all 4, keyboard-only approval reached in 41 Tabs with visible focus and persisted across reload; `check-types` clean; build passes. (A11y tab count rose from 38 to 41 because the redesigned hero/banner add call-to-action links before the exception list.)

## 16. Still open (honest list)

- **Stress degradation:** at 10× volume the rules-only close rate drops to 6.2% (precision 100%, ₹0 wrongly cleared) because most narrations carry no invoice reference and customers have ~10× more open invoices; 2,211 receipts went to review, 1,452 of them hitting the ">16 open invoices and no reference" safety cap. Not fixed by loosening caps — next step is richer reference extraction.
- **No live Razorpay test-mode run:** test keys were not present; the client is mocked/fixture-tested and Settlement Recon shape is doc-verified only.
- **No human "friend" usability run** yet — the automated gate flow passes, but a person with no context has not been timed.
- **Real-world certificate layouts** may need an LLM fallback beyond the deterministic parser.
