/**
 * What TDS *should* a customer have deducted on one of our invoices?
 *
 * Pure function of the invoice, the customer's year-to-date history with us for the
 * same nature of payment, and our PAN / lower-deduction-certificate status. The
 * reconciler compares this with what was actually deducted (receipt) and what was
 * actually deposited (Form 168 / 26AS).
 */
import { bpsOf, type Paise, roundToRupee } from "../money.ts";
import { type Act, actFor, type Nature, ruleFor, type TdsRule } from "./table.ts";

/**
 * Floor rate when the payee's PAN is missing or inoperative: s.397(2)(b)(i) of the 2025 Act
 * (old s.206AA): higher of the table rate and 20%, or 5% for purchase of goods / e-commerce.
 * Source: docs/research/tds-rules-verification.md §3.
 */
export const noPanFloorBps = (nature: Nature): number => (nature === "goods_purchase" || nature === "ecommerce" ? 500 : 2000);

/**
 * No current rule rounds TDS to the rupee (old s.288B was substituted in 2006; the 2025 Act's
 * s.516 rounds only total income/tax payable). TRACES computes in paise, many deductors round to
 * the rupee. Default exact; the matcher tolerates ±₹1 either way.
 */
export type Rounding = "paise" | "rupee";

export type InvoiceForTds = {
  id: string;
  nature: Nature;
  /** Date the customer credited (booked) the invoice; usually the invoice date. */
  creditDate: string;
  /** Date paid, if paid before being credited (advance). */
  paymentDate?: string | null;
  taxable: Paise;
  gst: Paise;
  /** GST shown separately on the invoice → TDS on taxable value only. */
  gstShownSeparately: boolean;
};

/** Same customer, same nature of payment, same tax year, everything credited before this invoice. */
export type YearToDate = {
  creditedBefore: Paise;
  /** Part of creditedBefore on which TDS was already deducted. */
  deductedBaseBefore: Paise;
};

export type LowerCertificate = {
  id: string;
  rateBps: number;
  validFrom: string;
  validTo: string;
  /** Amount the certificate covers, and how much of it is already used. */
  limit: Paise;
  consumedBefore: Paise;
};

export type PayeeStatus = { panValid: boolean; lowerCertificate?: LowerCertificate | null };

export type ExpectedTds = {
  act: Act;
  rule: TdsRule;
  applies: boolean;
  /** Amount TDS is computed on, including any catch-up on earlier sums. */
  base: Paise;
  /** Earlier, undeducted sums pulled in because the aggregate threshold was crossed now. */
  catchUpBase: Paise;
  rateBps: number;
  tds: Paise;
  reasons: string[];
};

export const expectedTds = (inv: InvoiceForTds, ytd: YearToDate, payee: PayeeStatus, rounding: Rounding = "paise"): ExpectedTds => {
  const act = actFor(inv.creditDate, inv.paymentDate);
  const rule = ruleFor(act, inv.nature);
  const reasons: string[] = [`${act === "ITA2025" ? `code ${rule.paymentCode} (${rule.section})` : `section ${rule.section}`}: ${rule.label}`];
  const thisBase = inv.gstShownSeparately ? inv.taxable : inv.taxable + inv.gst;
  reasons.push(inv.gstShownSeparately ? "GST shown separately: TDS on taxable value only (Circular 23/2017, continued by s.536(2)(j))" : "GST not shown separately: TDS on full amount");

  const { mode, single, aggregate } = rule.threshold;
  const aggAfter = ytd.creditedBefore + thisBase;
  const undeducted = Math.max(0, ytd.creditedBefore - ytd.deductedBaseBefore);
  let applies = false;
  let base = 0;
  let catchUpBase = 0;

  switch (mode) {
    case "none":
      applies = true;
      base = thisBase;
      break;
    case "single_or_aggregate":
      if (aggregate !== null && aggAfter > aggregate) {
        applies = true;
        catchUpBase = undeducted;
        base = thisBase + undeducted;
        reasons.push(`year's aggregate ${aggAfter / 100} > ${aggregate / 100}`);
      } else if (single !== null && thisBase > single) {
        applies = true;
        base = thisBase;
        reasons.push(`single sum > ${single / 100}`);
      } else {
        reasons.push("below single and aggregate thresholds");
      }
      break;
    case "aggregate":
      if (aggregate !== null && aggAfter > aggregate) {
        applies = true;
        catchUpBase = undeducted;
        base = thisBase + undeducted;
        reasons.push(`year's aggregate ${aggAfter / 100} > ${aggregate / 100}`);
      } else {
        reasons.push("below aggregate threshold");
      }
      break;
    case "per_month":
      if (single !== null && thisBase > single) {
        applies = true;
        base = thisBase;
      } else {
        reasons.push("monthly amount below threshold");
      }
      break;
    case "excess_over": {
      const limit = aggregate ?? 0;
      base = Math.max(0, aggAfter - limit) - Math.max(0, ytd.creditedBefore - limit);
      applies = base > 0;
      reasons.push(applies ? `only the part above ${limit / 100} for the year` : "year's purchases not above limit");
      break;
    }
    default:
      break;
  }
  if (catchUpBase > 0) {
    reasons.push(`catch-up: TDS also due on earlier ${catchUpBase / 100} credited without deduction`);
  }

  let rateBps = applies ? rule.rateBps : 0;
  const cert = payee.lowerCertificate;
  if (applies && !payee.panValid) {
    rateBps = Math.max(rule.rateBps, noPanFloorBps(inv.nature));
    reasons.push(`payee PAN missing/inoperative (s.397(2)): ${rateBps / 100}%`);
  } else if (applies && cert && inv.creditDate >= cert.validFrom && inv.creditDate <= cert.validTo && cert.consumedBefore + base <= cert.limit) {
    rateBps = cert.rateBps;
    reasons.push(`lower-deduction certificate ${cert.id}: ${cert.rateBps / 100}%`);
  } else if (applies && cert) {
    reasons.push(`certificate ${cert.id} not applicable (date or limit)`);
  }

  return { act, rule, applies, base: applies ? base : 0, catchUpBase, rateBps, tds: applies ? (rounding === "rupee" ? roundToRupee(bpsOf(base, rateBps)) : bpsOf(base, rateBps)) : 0, reasons };
};
