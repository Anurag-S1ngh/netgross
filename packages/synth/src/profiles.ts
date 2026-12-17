/**
 * Customer archetypes. Each customer of the synthetic merchant gets one; the archetype decides
 * what it buys, how it pays and which mistakes it makes. Every mistake is a planted case with a
 * known outcome in the answer key.
 */
import type { Rounding } from "@netgross/core/rules/expected.ts";
import type { Nature } from "@netgross/core/rules/table.ts";
import type { Rail } from "@netgross/core/world/types.ts";

export type Profile = {
  archetype: string;
  natures: Nature[];
  /** Taxable value per invoice, rupees. */
  size: [number, number];
  perMonth: [number, number];
  payDelay: [number, number];
  clubbing: number;
  rails: Rail[];
  rounding: Rounding;
  emailProb: number;
  writesOldSections: boolean;
  gstInclusive?: boolean;
  /** Takes 2% (code 1026) on professional fees that need 10% (1027). */
  shortDeduct?: boolean;
  /** Share of deductions never deposited/filed, though the customer claims them. */
  notDepositedShare?: number;
  /** Files one quarter under a mistyped PAN of the merchant. */
  wrongPan?: boolean;
  /** Files Q2 TY2026-27 without a matching challan (booking status U). */
  lateDeposit?: boolean;
  noCertificates?: boolean;
  /** March invoices paid in April and deducted at payment under the new Act. */
  deductAtPayment?: boolean;
  partPayer?: boolean;
  advancePayer?: boolean;
  correctionDuplicates?: boolean;
  /** Merchant holds a Form 128 lower-deduction certificate for this deductor. */
  lowerCertificateBps?: number;
  /** Opening year-to-date (Apr–Dec 2025) credited, rupees, per nature. 0 = new customer. */
  openingYtd: number;
};

const BANK: Rail[] = ["neft", "neft", "rtgs", "imps"];
const MIXED: Rail[] = ["neft", "razorpay", "upi", "imps", "neft"];

const base = (o: Partial<Profile> & Pick<Profile, "archetype" | "natures" | "size">): Profile => ({
  perMonth: [1, 3],
  payDelay: [10, 45],
  clubbing: 0.35,
  rails: BANK,
  rounding: "rupee",
  emailProb: 0.2,
  writesOldSections: false,
  openingYtd: 3_00_000,
  ...o,
});

/** 25 archetypes; `lateDepositors` extra late depositors replace punctual payers. */
export const archetypes = (lateDepositors: number): Profile[] => {
  const punctual: Profile[] = [
    base({ archetype: "punctual_professional", natures: ["fees_professional"], size: [60_000, 4_00_000], emailProb: 0.3 }),
    base({ archetype: "punctual_professional", natures: ["fees_professional", "fees_technical"], size: [80_000, 3_00_000], rails: MIXED }),
    base({ archetype: "punctual_technical", natures: ["fees_technical"], size: [1_00_000, 6_00_000], rounding: "paise" }),
    base({ archetype: "punctual_technical", natures: ["fees_technical"], size: [50_000, 2_50_000], rails: MIXED, writesOldSections: true, emailProb: 0.35 }),
    base({ archetype: "punctual_contractor", natures: ["contractor_other"], size: [40_000, 5_00_000] }),
    base({ archetype: "punctual_contractor", natures: ["contractor_other", "fees_technical"], size: [35_000, 2_00_000], rails: MIXED, writesOldSections: true }),
    base({ archetype: "punctual_mixed", natures: ["fees_professional", "fees_technical"], size: [70_000, 2_00_000], clubbing: 0.6, emailProb: 0.4 }),
    base({ archetype: "commission_agent", natures: ["commission"], size: [15_000, 90_000], openingYtd: 0 }),
  ];
  const late: Profile[] = Array.from({ length: Math.max(0, lateDepositors) }, () =>
    base({ archetype: "late_depositor", natures: ["fees_technical", "contractor_other"], size: [60_000, 3_00_000], lateDeposit: true }),
  );
  const special: Profile[] = [
    base({ archetype: "threshold_professional", natures: ["fees_professional"], size: [12_000, 30_000], perMonth: [1, 1], openingYtd: 0, clubbing: 0.2 }),
    base({ archetype: "threshold_contractor", natures: ["contractor_other"], size: [14_000, 29_000], perMonth: [1, 2], openingYtd: 0, clubbing: 0.2 }),
    base({ archetype: "gst_inclusive", natures: ["fees_professional", "fees_technical"], size: [60_000, 3_00_000], gstInclusive: true, emailProb: 0.4 }),
    base({ archetype: "short_deductor", natures: ["fees_professional"], size: [60_000, 3_00_000], shortDeduct: true, emailProb: 0.4 }),
    base({ archetype: "not_depositor", natures: ["fees_technical", "fees_professional"], size: [80_000, 3_00_000], notDepositedShare: 0.35, emailProb: 0.5 }),
    base({ archetype: "wrong_pan", natures: ["fees_professional", "contractor_other"], size: [60_000, 3_00_000], wrongPan: true }),
    base({ archetype: "late_depositor", natures: ["fees_technical"], size: [60_000, 2_50_000], lateDeposit: true }),
    base({ archetype: "no_certificates", natures: ["contractor_other", "fees_technical"], size: [50_000, 2_50_000], noCertificates: true }),
    base({ archetype: "transition_trap", natures: ["fees_professional", "contractor_other"], size: [80_000, 3_00_000], deductAtPayment: true, emailProb: 0.3 }),
    base({ archetype: "transition_trap", natures: ["fees_technical"], size: [1_00_000, 4_00_000], deductAtPayment: true, writesOldSections: true }),
    base({ archetype: "part_payer", natures: ["fees_professional", "contractor_other"], size: [1_00_000, 5_00_000], partPayer: true, clubbing: 0 }),
    base({ archetype: "advance_payer", natures: ["fees_technical"], size: [80_000, 3_00_000], advancePayer: true, clubbing: 0, rails: ["razorpay", "neft"] }),
    base({ archetype: "correction_duplicates", natures: ["fees_technical", "fees_professional"], size: [50_000, 2_00_000], correctionDuplicates: true }),
    base({ archetype: "lower_certificate", natures: ["fees_professional"], size: [80_000, 3_00_000], lowerCertificateBps: 200, emailProb: 0.4 }),
    base({ archetype: "goods_buyer", natures: ["goods_purchase"], size: [6_00_000, 14_00_000], perMonth: [1, 1], openingYtd: 60_00_000, rounding: "paise", rails: ["rtgs"] }),
    base({ archetype: "rent_payer", natures: ["rent_building"], size: [60_000, 60_000], perMonth: [1, 1], payDelay: [3, 8], clubbing: 0 }),
    base({ archetype: "razorpay_payer", natures: ["fees_technical", "fees_professional"], size: [30_000, 1_50_000], rails: ["razorpay"], openingYtd: 2_00_000, perMonth: [2, 4] }),
  ];
  return [...punctual.slice(0, Math.max(0, punctual.length - late.length)), ...late, ...special];
};
