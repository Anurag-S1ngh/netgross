/**
 * For every invoice: the TDS the law requires, and every amount a real deductor plausibly took.
 *
 * Each "deductor model" is a way customers actually compute TDS. Each runs its own year-to-date
 * ledger per (customer, nature, tax year), because thresholds and catch-up depend on history:
 *   law          what the law requires (GST excluded when shown separately, Form 128 certificate applied)
 *   gross_base   same rate, computed on the GST-inclusive amount (a common over-deduction)
 *   fts_for_prof professional fees (10%, 1027) treated as technical services (2%, 1026)
 *   none         no TDS at all
 * each under exact-paise and rupee rounding. The solver picks among these; nothing outside
 * this list can be "explained".
 */
import type { Paise } from "../money.ts";
import { type ExpectedTds, expectedTds, type Rounding } from "../rules/expected.ts";
import type { Nature } from "../rules/table.ts";
import type { Customer, Invoice, LowerCertificate, OpeningYtd } from "../world/types.ts";

export type DeductorModel = "law" | "gross_base" | "fts_for_prof" | "none";
export const MODELS: readonly DeductorModel[] = ["law", "gross_base", "fts_for_prof", "none"];

export type TdsOption = { model: DeductorModel; rounding: Rounding; tds: Paise; rateBps: number; detail: ExpectedTds | null };

export type InvoiceTdsView = {
  invoiceId: string;
  /** Law, per rounding convention. */
  law: Record<Rounding, ExpectedTds>;
  /** Distinct amounts a deductor may have taken (deduplicated by amount; first model wins the label). */
  options: TdsOption[];
};

const TRANSITION = "2026-04-01";
const yearOf = (d: string) => (d < TRANSITION ? "FY2025-26" : "TY2026-27");

type Ytd = { creditedBefore: Paise; deductedBaseBefore: Paise };

const runModel = (
  model: Exclude<DeductorModel, "none">,
  rounding: Rounding,
  invoices: readonly Invoice[],
  customers: ReadonlyMap<string, Customer>,
  opening: readonly OpeningYtd[],
  certs: readonly LowerCertificate[],
): Map<string, ExpectedTds> => {
  const ytd = new Map<string, Ytd>();
  for (const o of opening) {
    ytd.set(`${o.customerId}|${o.nature}|FY2025-26`, { creditedBefore: o.creditedBefore, deductedBaseBefore: o.deductedBaseBefore });
  }
  const certUsed = new Map<string, Paise>();
  const out = new Map<string, ExpectedTds>();
  const sorted = [...invoices].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  for (const inv of sorted) {
    const k = `${inv.customerId}|${inv.nature}|${yearOf(inv.date)}`;
    const y = ytd.get(k) ?? { creditedBefore: 0, deductedBaseBefore: 0 };
    ytd.set(k, y);
    const tan = customers.get(inv.customerId)?.tan;
    const lc = certs.find((c) => c.deductorTan === tan && c.nature === inv.nature);
    const nature: Nature = model === "fts_for_prof" && inv.nature === "fees_professional" ? "fees_technical" : inv.nature;
    const shown = model === "gross_base" ? false : inv.gstShownSeparately;
    const e = expectedTds(
      { id: inv.id, nature, creditDate: inv.date, paymentDate: null, taxable: inv.taxable, gst: inv.gst, gstShownSeparately: shown },
      { ...y },
      { panValid: true, lowerCertificate: lc ? { ...lc, consumedBefore: certUsed.get(lc.id) ?? 0 } : null },
      rounding,
    );
    out.set(inv.id, e);
    y.creditedBefore += shown ? inv.taxable : inv.gross;
    y.deductedBaseBefore += e.applies ? e.base : 0;
    if (lc && e.reasons.some((r) => r.startsWith("lower-deduction"))) {
      certUsed.set(lc.id, (certUsed.get(lc.id) ?? 0) + e.base);
    }
  }
  return out;
};

export const tdsViews = (
  invoices: readonly Invoice[],
  customers: readonly Customer[],
  opening: readonly OpeningYtd[],
  certs: readonly LowerCertificate[],
): Map<string, InvoiceTdsView> => {
  const custMap = new Map(customers.map((c) => [c.id, c]));
  const roundings: Rounding[] = ["paise", "rupee"];
  const runs = new Map<string, Map<string, ExpectedTds>>();
  for (const m of MODELS) {
    if (m === "none") {
      continue;
    }
    for (const r of roundings) {
      runs.set(`${m}|${r}`, runModel(m, r, invoices, custMap, opening, certs));
    }
  }
  const views = new Map<string, InvoiceTdsView>();
  for (const inv of invoices) {
    const law = {
      paise: runs.get("law|paise")?.get(inv.id) as ExpectedTds,
      rupee: runs.get("law|rupee")?.get(inv.id) as ExpectedTds,
    };
    const options: TdsOption[] = [];
    const seen = new Set<Paise>();
    for (const m of MODELS) {
      for (const r of roundings) {
        const e = m === "none" ? null : (runs.get(`${m}|${r}`)?.get(inv.id) ?? null);
        const tds = e ? e.tds : 0;
        if (m === "fts_for_prof" && inv.nature !== "fees_professional") {
          continue;
        }
        if (!seen.has(tds)) {
          seen.add(tds);
          options.push({ model: m, rounding: r, tds, rateBps: e?.rateBps ?? 0, detail: e });
        }
      }
    }
    views.set(inv.id, { invoiceId: inv.id, law, options });
  }
  return views;
};

/** Which deviation from the law does a deducted amount represent? */
export const classifyDeduction = (view: InvoiceTdsView, deducted: Paise): { option: TdsOption | null; lawTds: Paise; diff: Paise } => {
  const option = view.options.find((o) => o.tds === deducted) ?? null;
  const rounding = option?.rounding ?? "paise";
  const lawTds = view.law[rounding].tds;
  return { option, lawTds, diff: deducted - lawTds };
};
