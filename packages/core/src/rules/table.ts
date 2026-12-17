/**
 * Versioned TDS rule table for payments to residents.
 *
 * Two regimes live side by side because a merchant's year straddles them:
 *  - Income-tax Act, 1961 (sections 194C, 194J, ...): credit/payment up to 31 Mar 2026
 *  - Income-tax Act, 2025 (section 393(1) table, 4-digit payment codes): from 1 Apr 2026
 *
 * Every row cites its source. Rows marked `verify` are awaiting confirmation in
 * docs/research/tds-rules-verification.md and must not be relied on for a demo claim
 * until cleared.
 */
import type { Paise } from "../money.ts";

export type Act = "ITA1961" | "ITA2025";

export type Nature =
  | "contractor_individual"
  | "contractor_other"
  | "fees_technical"
  | "fees_professional"
  | "director_fees"
  | "commission"
  | "rent_plant"
  | "rent_building"
  | "goods_purchase"
  | "ecommerce";

/**
 * How the threshold works:
 *  - single_or_aggregate: deduct if this sum > single, or if the year's aggregate > aggregate (contractors)
 *  - aggregate: deduct once the year's aggregate > aggregate (fees, commission)
 *  - per_month: deduct if the monthly amount > single (rent)
 *  - excess_over: deduct only on the part of the year's aggregate above `aggregate` (purchase of goods)
 *  - none: always deduct
 */
export type ThresholdMode = "single_or_aggregate" | "aggregate" | "per_month" | "excess_over" | "none";

export type TdsRule = {
  act: Act;
  nature: Nature;
  label: string;
  /** "194C" under the 1961 Act, "393(1) Sl. 6(i)" under the 2025 Act. */
  section: string;
  /** Four-digit code used in Form 140 / Form 168 (2025 Act only). */
  paymentCode: string | null;
  rateBps: number;
  threshold: { mode: ThresholdMode; single: Paise | null; aggregate: Paise | null };
  sources: string[];
  verify?: string;
};

export const TRANSITION_DATE = "2026-04-01";

const L = 100; // paise per rupee, for readability below
const S_TAXMANN = "https://www.taxmann.com/post/blog/section-393-income-tax-act-2025-tds";
const S_PJ = "https://pardeepjha.com/blog/tds-rate-chart-fy-2026-27-section-393-income-tax-act-2025";
const S_KHANALS = "https://khanals.in/insights/tds-payment-codes-income-tax-act-2025";
const S_ACT = "https://indiacode.ecourtsindia.com/income-tax-act-2025/section/393";

type Common = Omit<TdsRule, "act" | "section" | "paymentCode" | "sources">;

const COMMON: Record<Nature, Common> = {
  contractor_individual: { nature: "contractor_individual", label: "Payment to contractor (individual/HUF)", rateBps: 100, threshold: { mode: "single_or_aggregate", single: 30_000 * L, aggregate: 1_00_000 * L } },
  contractor_other: { nature: "contractor_other", label: "Payment to contractor (company/firm/others)", rateBps: 200, threshold: { mode: "single_or_aggregate", single: 30_000 * L, aggregate: 1_00_000 * L } },
  fees_technical: { nature: "fees_technical", label: "Fees for technical services", rateBps: 200, threshold: { mode: "aggregate", single: null, aggregate: 50_000 * L } },
  fees_professional: { nature: "fees_professional", label: "Fees for professional services", rateBps: 1000, threshold: { mode: "aggregate", single: null, aggregate: 50_000 * L } },
  director_fees: { nature: "director_fees", label: "Director's fees (not salary)", rateBps: 1000, threshold: { mode: "none", single: null, aggregate: null } },
  commission: { nature: "commission", label: "Commission or brokerage", rateBps: 200, threshold: { mode: "aggregate", single: null, aggregate: 20_000 * L } },
  rent_plant: { nature: "rent_plant", label: "Rent of plant & machinery", rateBps: 200, threshold: { mode: "per_month", single: 50_000 * L, aggregate: null } },
  rent_building: { nature: "rent_building", label: "Rent of land/building/furniture", rateBps: 1000, threshold: { mode: "per_month", single: 50_000 * L, aggregate: null } },
  goods_purchase: { nature: "goods_purchase", label: "Purchase of goods (buyer turnover > ₹10 cr)", rateBps: 10, threshold: { mode: "excess_over", single: null, aggregate: 50_00_000 * L } },
  ecommerce: { nature: "ecommerce", label: "E-commerce operator to participant", rateBps: 10, threshold: { mode: "none", single: null, aggregate: null } },
};

const OLD: Record<Nature, string> = {
  contractor_individual: "194C",
  contractor_other: "194C",
  fees_technical: "194J",
  fees_professional: "194J",
  director_fees: "194J",
  commission: "194H",
  rent_plant: "194-I",
  rent_building: "194-I",
  goods_purchase: "194Q",
  ecommerce: "194-O",
};

const NEW: Record<Nature, { section: string; code: string }> = {
  contractor_individual: { section: "393(1) Sl. 6(i)", code: "1023" },
  contractor_other: { section: "393(1) Sl. 6(i)", code: "1024" },
  fees_technical: { section: "393(1) Sl. 6(iii)", code: "1026" },
  fees_professional: { section: "393(1) Sl. 6(iii)", code: "1027" },
  director_fees: { section: "393(1) Sl. 6(iii)", code: "1028" },
  commission: { section: "393(1) Sl. 1(ii)", code: "1006" },
  rent_plant: { section: "393(1) Sl. 2(ii)", code: "1008" },
  rent_building: { section: "393(1) Sl. 2(ii)", code: "1009" },
  goods_purchase: { section: "393(1) Sl. 8(ii)", code: "1031" },
  ecommerce: { section: "393(1) Sl. 8(v)", code: "1035" },
};

export const RULES: readonly TdsRule[] = (Object.keys(COMMON) as Nature[]).flatMap((nature) => [
  {
    ...COMMON[nature],
    act: "ITA1961" as const,
    section: OLD[nature],
    paymentCode: null,
    sources: [S_TAXMANN],
    verify: "FY 2025-26 rates/thresholds after Finance Act 2025; confirm in research note",
  },
  {
    ...COMMON[nature],
    act: "ITA2025" as const,
    section: NEW[nature].section,
    paymentCode: NEW[nature].code,
    sources: [S_ACT, S_PJ, S_KHANALS],
  },
]);

export const ruleFor = (act: Act, nature: Nature): TdsRule => {
  const r = RULES.find((x) => x.act === act && x.nature === nature);
  if (!r) {
    throw new Error(`no TDS rule for ${act}/${nature}`);
  }
  return r;
};

/** Which Act governs: TDS is due at credit or payment, whichever is earlier. */
export const actFor = (creditDate: string, paymentDate?: string | null): Act => {
  const event = paymentDate && paymentDate < creditDate ? paymentDate : creditDate;
  return event >= TRANSITION_DATE ? "ITA2025" : "ITA1961";
};

/** Map anything a human writes ("194J", "u/s 194-J", "1027", "393(1) 6(iii)") to candidate natures. */
export const naturesFromCitation = (raw: string): Nature[] => {
  const s = raw.toUpperCase().replace(/[\s.\-/]|U\/S|SEC(TION)?/g, "");
  const byCode = RULES.filter((r) => r.paymentCode && s.includes(r.paymentCode)).map((r) => r.nature);
  if (byCode.length) {
    return [...new Set(byCode)];
  }
  const byOld = (Object.keys(OLD) as Nature[]).filter((n) => s.includes(OLD[n].replace(/-/g, "")));
  return [...new Set(byOld)];
};

/** Every rate a deductor might plausibly have applied; the solver searches over these. */
export const PLAUSIBLE_RATES_BPS = [0, 10, 100, 200, 1000, 2000] as const;
