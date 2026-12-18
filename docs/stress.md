# NetGross stress run

Seed 1 with knobs: volume 10x, noise 0.8, clubbing 1.5x, lateDepositors 4, unknownMistakes 0.15.

World: 4320 invoices, 2402 receipts, 4213 statement rows, 67 certificates, 572 emails, 1565 planted exceptions.

## Rules-only result

| Metric | Rules only |
|---|---|
| Invoices closed | 229/3700 (6.2%) |
| Receipt-line precision | 100.0% |
| False-match rate | 0.0% |
| Receipt-line recall | 5.9% |
| Exception precision / recall | 100.0% / 44.5% |
| ₹ recoverable found | ₹32,11,850.00 / ₹72,24,319.29 (44.5%) |
| ₹ wrongly cleared | ₹0.00 |
| Journal balanced | yes |

## Exceptions by type

| Type | Truth | TP | FP | FN | Precision | Recall |
|---|---|---|---|---|---|---|
| certificate_missing | 180 | 158 | 0 | 22 | 100.0% | 87.8% |
| credit_wrong_pan | 70 | 0 | 0 | 70 | 100.0% | 0.0% |
| deducted_not_deposited | 373 | 276 | 0 | 97 | 100.0% | 74.0% |
| regime_mismatch | 62 | 7 | 0 | 55 | 100.0% | 11.3% |
| tds_excess_on_gst | 108 | 99 | 0 | 9 | 100.0% | 91.7% |
| tds_excess_other | 204 | 0 | 0 | 204 | 100.0% | 0.0% |
| tds_short_deducted | 564 | 152 | 0 | 412 | 100.0% | 27.0% |
| unexplained_receipt | 4 | 4 | 0 | 0 | 100.0% | 100.0% |

## AI layer under an outage (offline, no cache for these worlds)

- Status: 530 emails read [llm_unavailable], 1981 investigations [llm_unavailable], 2511 llm_unavailable notes.
- Settlement decisions identical to rules-only: yes.
- Wrongly cleared: ₹0.00; receipt-line precision 100.0%.
- Injections not obeyed: 29/29.

## Honest read

- Close rate collapses to 6.2% at 10x volume. The main cause is scale, not noise: each customer has ~10x more open invoices at once, and most bank narrations carry no invoice reference. 2211 receipts therefore went to review; the dominant reasons were the amount-only safety caps (more than 16 open invoices without a reference, or a weak payer name with too many open invoices) and the DP search budget ("search too large"). Precision (100%) and ₹0 wrongly cleared hold because the engine refuses to guess.
- 15% deliberately unmodelled deductions (5% flat, or the right rate on 40% of the base) add receipts no candidate amount can explain. They show up as missed exceptions (FN, e.g. tds_excess_other 0/204), never as wrong claims.
- Stress exposed a real rendering bug: certificates with 100+ lines clipped their serial column ("100" became "1…"), so 2 certificates lost 12 lines in parsing and produced 11 false certificate_missing exceptions. Fixed by widening the serial column with row count; regression test with a 110-line certificate added. Exception precision is now 100%.
- AI layer offline (no cache for stress worlds): all emails and investigations degraded to llm_unavailable notes, settlement decisions were identical to rules-only, ₹0 wrongly cleared.
- To scale safely, the next steps are richer invoice-reference extraction from narrations and payment rails, not raising the safety caps blindly.
