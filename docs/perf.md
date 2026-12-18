# NetGross performance (measured, not part of the reproducible scorecard)

Environment: Bun 1.4.4, darwin/arm64, Apple M1.

Scope: held-out seeds 101, 102, 103, 104, 105, 106, 107, 108, 109, 110 — 4258 invoices, 3325 receipts, 674 certificates (PDFs rendered and parsed), LLM answers replayed from the committed cache (offline).

| Stage | Total (ms) | Per 100 invoices (ms) | Throughput (invoices/s) |
|---|---|---|---|
| Generate world + write PDFs | 3813.4 | 89.6 | 1116.6 |
| Load: parse world + certificate PDFs | 3116.5 | 73.2 | 1366.3 |
| Rules-only reconcile (incl. exact DP) | 1331.7 | 31.3 | 3197.4 |
| Full AI pipeline, offline cache replay | 3444.7 | 80.9 | 1236.1 |

Live LLM latency and token use (Phase 3 live run, same held-out worlds, DeepSeek V4.1 Flash via OpenCode Go): 975 HTTP requests (853 distinct cached answers; the rest were rate-limit retries), 2,118,711 prompt + 746,925 completion tokens for 10 worlds, roughly 2–4 minutes per world dominated by the investigator. Cost per 100 invoices: 20.0 cached LLM answers (live attempts 22.9 per 100 invoices).

Notes:
- Rules-only latency includes the exact DP solver, statement linking, exceptions, balanced journal and audit trail.
- Offline AI replay reads cached answers from disk; it measures deterministic replay cost, not model latency.
- Setup/hardware noise on this machine is large (shared laptop); treat throughput as order-of-magnitude.
