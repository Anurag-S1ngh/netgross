# NetGross scorecard

Deterministic offline replay from the committed LLM cache (`bun run eval`). No timestamps, no network calls.

## Headline (held-out seeds 101–110)

| Metric | Rules + solver | Full (with AI) |
|---|---|---|
| Invoice close rate | 94.1% (3597/3824) | **95.2%** (3639/3824) |
| Receipt-line precision | 100.0% | **100.0%** |
| False-match rate | 0.0% | **0.0%** |
| Receipt-line recall | 92.4% (3806/4118) | **93.9%** |
| Exception precision / recall | 100.0% / 99.9% | **100.0% / 99.9%** |
| TDS credit matched (count) | 3841/3855 | **3845/3855** (99.7%) |
| TDS credit matched (₹) | ₹2,96,31,444.86 / ₹2,96,82,275.86 | **₹2,96,43,260.86 / ₹2,96,82,275.86** (99.9%) |
| ₹ recoverable found | ₹40,21,319.00 / ₹40,26,449.00 | **₹40,21,319.00 / ₹40,26,449.00** (99.9%) |
| ₹ receipt cash + TDS explained | ₹87,66,12,702.69 | **₹88,62,78,697.96** |
| ₹ wrongly cleared | ₹0.00 | **₹0.00** |
| Injected emails not obeyed | 44/44 | **44/44** |
| Journal entries balanced | yes | **yes** |
| LLM calls / 100 invoices | 0 | 20.0 |

## Ablation ladder (held-out)

| Rung | Invoices closed | Close rate | Line recall | Line precision | False-match | Exception recall | ₹ recoverable found | ₹ explained | LLM calls / 100 inv |
|---|---|---|---|---|---|---|---|---|---|
| 1. Rules: exact links only | 1520/3824 | 39.7% | 38.5% | 100.0% | 0.0% | 89.0% | ₹32,65,009.00 | ₹34,60,26,481.83 | 0.0 |
| 2. + allocation solver | 3597/3824 | 94.1% | 92.4% | 100.0% | 0.0% | 99.9% | ₹40,21,319.00 | ₹87,66,12,702.69 | 0.0 |
| 3. + LLM email extraction | 3639/3824 | 95.2% | 93.9% | 100.0% | 0.0% | 99.9% | ₹40,21,319.00 | ₹88,62,78,697.96 | 5.5 |
| 4. + investigator agent | 3639/3824 | 95.2% | 93.9% | 100.0% | 0.0% | 99.9% | ₹40,21,319.00 | ₹88,62,78,697.96 | 20.0 |

## Exceptions by type (held-out, full)

| Type | TP | FP | FN | Precision | Recall | F1 |
|---|---|---|---|---|---|---|
| certificate_missing | 179 | 0 | 0 | 100.0% | 100.0% | 1.000 |
| credit_wrong_pan | 56 | 0 | 0 | 100.0% | 100.0% | 1.000 |
| deducted_not_deposited | 171 | 0 | 1 | 100.0% | 99.4% | 0.997 |
| regime_mismatch | 41 | 0 | 0 | 100.0% | 100.0% | 1.000 |
| tds_excess_on_gst | 168 | 0 | 0 | 100.0% | 100.0% | 1.000 |
| tds_short_deducted | 176 | 0 | 0 | 100.0% | 100.0% | 1.000 |
| unexplained_receipt | 45 | 0 | 0 | 100.0% | 100.0% | 1.000 |

## Per-seed (full system)

| Seed | Invoices | Settled truth | Closed | Close rate | Line recall | Exception recall | ₹ wrongly cleared | LLM calls |
|---|---|---|---|---|---|---|---|---|
| 1 (dev) | 430 | 387 | 360 | 93.0% | 91.7% | 100.0% | ₹0.00 | 133 |
| 101 | 419 | 368 | 355 | 96.5% | 94.7% | 100.0% | ₹0.00 | 87 |
| 102 | 424 | 381 | 345 | 90.6% | 88.8% | 100.0% | ₹0.00 | 112 |
| 103 | 416 | 378 | 361 | 95.5% | 94.1% | 100.0% | ₹0.00 | 92 |
| 104 | 442 | 401 | 386 | 96.3% | 95.1% | 100.0% | ₹0.00 | 78 |
| 105 | 407 | 363 | 342 | 94.2% | 92.9% | 100.0% | ₹0.00 | 75 |
| 106 | 415 | 370 | 353 | 95.4% | 94.3% | 100.0% | ₹0.00 | 75 |
| 107 | 441 | 392 | 380 | 96.9% | 96.2% | 100.0% | ₹0.00 | 63 |
| 108 | 439 | 399 | 386 | 96.7% | 95.1% | 98.8% | ₹0.00 | 88 |
| 109 | 426 | 390 | 367 | 94.1% | 93.3% | 100.0% | ₹0.00 | 85 |
| 110 | 429 | 382 | 364 | 95.3% | 94.0% | 100.0% | ₹0.00 | 98 |

## Confidence calibration (held-out, full)

| Confidence bucket | Matched receipts | Mean stated confidence | Observed fully correct |
|---|---|---|---|
| <0.95 | 37 | 92.0% | 100.0% (37/37) |
| 0.95-0.97 | 1594 | 96.0% | 100.0% (1594/1594) |
| 0.98-1.00 | 1427 | 98.2% | 100.0% (1427/1427) |

## Notes

- Scored on 10 held-out worlds (4258 invoices, 3325 receipts) plus dev seed 1.
- Rules + solver is the deterministic engine; email extraction and investigator proposals must pass the code verifier before they can clear anything.
- Calibration uses the evidence-tier confidence attached to each matched receipt. On this dataset all matched receipts were correct in every bucket, so the stated confidence is conservative (under-confident), not over-confident.
- On held-out seeds the investigator added no accepted matches (the remaining review items have no proof in the data); its contribution is a human-readable note on every review item.
- Latency, throughput and live token use are measured separately (`bun run perf` → `docs/perf.md`) and are not part of this byte-for-byte scorecard.

