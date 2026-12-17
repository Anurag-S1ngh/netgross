import { describe, expect, test } from "bun:test";
import { expectedTds, type InvoiceForTds, type PayeeStatus, type YearToDate } from "../src/rules/expected.ts";
import { actFor, naturesFromCitation, RULES, ruleFor } from "../src/rules/table.ts";
import { parseRupees, roundToRupee } from "../src/money.ts";

const R = (rupees: number) => Math.round(rupees * 100);
const inv = (o: Partial<InvoiceForTds> = {}): InvoiceForTds => ({
  id: "INV-2026-1001",
  nature: "fees_professional",
  creditDate: "2026-06-10",
  taxable: R(1_00_000),
  gst: R(18_000),
  gstShownSeparately: true,
  ...o,
});
const fresh: YearToDate = { creditedBefore: 0, deductedBaseBefore: 0 };
const ok: PayeeStatus = { panValid: true };

describe("which Act governs (transition on 1 Apr 2026)", () => {
  test("31 Mar 2026 credit → 1961 Act", () => expect(actFor("2026-03-31")).toBe("ITA1961"));
  test("1 Apr 2026 credit → 2025 Act", () => expect(actFor("2026-04-01")).toBe("ITA2025"));
  test("credited in March, paid in April → 1961 (earlier event)", () => expect(actFor("2026-03-28", "2026-04-05")).toBe("ITA1961"));
  test("advance paid in March, credited in April → 1961 (payment earlier)", () => expect(actFor("2026-04-03", "2026-03-30")).toBe("ITA1961"));
  test("credited and paid in April → 2025", () => expect(actFor("2026-04-10", "2026-04-20")).toBe("ITA2025"));
});

describe("rule table", () => {
  test("every nature has a rule under both Acts", () => {
    for (const r of RULES.filter((x) => x.act === "ITA2025")) {
      expect(() => ruleFor("ITA1961", r.nature)).not.toThrow();
    }
  });
  test("every 2025-Act rule has a 4-digit payment code", () => {
    for (const r of RULES.filter((x) => x.act === "ITA2025")) {
      expect(r.paymentCode).toMatch(/^\d{4}$/);
    }
  });
  test("payment codes are unique", () => {
    const codes = RULES.filter((x) => x.act === "ITA2025").map((r) => r.paymentCode);
    expect(new Set(codes).size).toBe(codes.length);
  });
  test("every rule cites a source", () => {
    for (const r of RULES) {
      expect(r.sources.length).toBeGreaterThan(0);
    }
  });
  test("professional fees: 194J ↔ 1027 at 10%", () => {
    expect(ruleFor("ITA1961", "fees_professional")).toMatchObject({ section: "194J", rateBps: 1000 });
    expect(ruleFor("ITA2025", "fees_professional")).toMatchObject({ paymentCode: "1027", rateBps: 1000 });
  });
  test("contractor (company): 194C ↔ 1024 at 2%", () => expect(ruleFor("ITA2025", "contractor_other")).toMatchObject({ paymentCode: "1024", rateBps: 200 }));
  test("technical fees: 1026 at 2%", () => expect(ruleFor("ITA2025", "fees_technical")).toMatchObject({ paymentCode: "1026", rateBps: 200 }));
});

describe("citations people actually write", () => {
  test("'u/s 194J' → the three 194J natures", () => expect(naturesFromCitation("u/s 194J").sort()).toEqual(["director_fees", "fees_professional", "fees_technical"]));
  test("'194-C' → contractor natures", () => expect(naturesFromCitation("194-C").sort()).toEqual(["contractor_individual", "contractor_other"]));
  test("'code 1027' → professional fees", () => expect(naturesFromCitation("code 1027")).toEqual(["fees_professional"]));
  test("'1024' → contractor (other)", () => expect(naturesFromCitation("TDS 1024")).toEqual(["contractor_other"]));
  test("'Sec. 194H' → commission", () => expect(naturesFromCitation("Sec. 194H")).toEqual(["commission"]));
  test("nonsense → nothing", () => expect(naturesFromCitation("as discussed")).toEqual([]));
});

describe("basic computation", () => {
  test("professional 10% on taxable, GST excluded", () => {
    const e = expectedTds(inv(), fresh, ok);
    expect(e).toMatchObject({ act: "ITA2025", applies: true, base: R(1_00_000), rateBps: 1000, tds: R(10_000) });
  });
  test("GST not shown separately → TDS on the full amount", () => {
    expect(expectedTds(inv({ gstShownSeparately: false }), fresh, ok).tds).toBe(R(11_800));
  });
  test("same invoice in March 2026 → same tax, 1961 section", () => {
    const e = expectedTds(inv({ creditDate: "2026-03-15" }), fresh, ok);
    expect(e.act).toBe("ITA1961");
    expect(e.rule.section).toBe("194J");
    expect(e.tds).toBe(R(10_000));
  });
  test("default rounding is exact paise (no rupee-rounding rule in force)", () => {
    expect(expectedTds(inv({ taxable: R(60_004.4) }), fresh, ok).tds).toBe(R(6000.44));
  });
  test("rupee rounding when the deductor rounds", () => {
    expect(expectedTds(inv({ taxable: R(60_004.4) }), fresh, ok, "rupee").tds).toBe(R(6000));
    expect(expectedTds(inv({ taxable: R(60_005) }), fresh, ok, "rupee").tds).toBe(R(6001));
  });
  test("technical fees 2%", () => expect(expectedTds(inv({ nature: "fees_technical" }), fresh, ok).tds).toBe(R(2000)));
  test("director fees: no threshold", () => expect(expectedTds(inv({ nature: "director_fees", taxable: R(5000) }), fresh, ok).tds).toBe(R(500)));
});

describe("thresholds", () => {
  test("professional ₹40k first bill of the year → no TDS", () => {
    expect(expectedTds(inv({ taxable: R(40_000) }), fresh, ok)).toMatchObject({ applies: false, tds: 0 });
  });
  test("professional crosses ₹50k aggregate → TDS on this AND the earlier undeducted ₹40k", () => {
    const e = expectedTds(inv({ taxable: R(20_000) }), { creditedBefore: R(40_000), deductedBaseBefore: 0 }, ok);
    expect(e).toMatchObject({ applies: true, base: R(60_000), catchUpBase: R(40_000), tds: R(6000) });
  });
  test("after crossing, no further catch-up", () => {
    const e = expectedTds(inv({ taxable: R(10_000) }), { creditedBefore: R(60_000), deductedBaseBefore: R(60_000) }, ok);
    expect(e).toMatchObject({ base: R(10_000), catchUpBase: 0, tds: R(1000) });
  });
  test("contractor single sum ₹35k > ₹30k → deduct on this sum only", () => {
    const e = expectedTds(inv({ nature: "contractor_other", taxable: R(35_000) }), { creditedBefore: R(20_000), deductedBaseBefore: 0 }, ok);
    expect(e).toMatchObject({ applies: true, base: R(35_000), catchUpBase: 0, tds: R(700) });
  });
  test("contractor ₹25k bills: 4th bill crosses ₹1L aggregate → catch-up on all four", () => {
    const e = expectedTds(inv({ nature: "contractor_other", taxable: R(25_001) }), { creditedBefore: R(75_000), deductedBaseBefore: 0 }, ok);
    expect(e).toMatchObject({ applies: true, base: R(1_00_001), catchUpBase: R(75_000), tds: R(2000.02) });
  });
  test("contractor exactly ₹1L aggregate (not more) → no TDS", () => {
    expect(expectedTds(inv({ nature: "contractor_other", taxable: R(25_000) }), { creditedBefore: R(75_000), deductedBaseBefore: 0 }, ok).applies).toBe(false);
  });
  test("contractor individual payee → 1%", () => expect(expectedTds(inv({ nature: "contractor_individual", taxable: R(40_000) }), fresh, ok).tds).toBe(R(400)));
  test("commission crosses ₹20k", () => {
    expect(expectedTds(inv({ nature: "commission", taxable: R(15_000) }), fresh, ok).applies).toBe(false);
    expect(expectedTds(inv({ nature: "commission", taxable: R(10_000) }), { creditedBefore: R(15_000), deductedBaseBefore: 0 }, ok).tds).toBe(R(500));
  });
  test("rent ₹60k/month → 10%", () => expect(expectedTds(inv({ nature: "rent_building", taxable: R(60_000) }), fresh, ok).tds).toBe(R(6000)));
  test("rent ₹45k/month → none", () => expect(expectedTds(inv({ nature: "rent_building", taxable: R(45_000) }), fresh, ok).applies).toBe(false));
  test("goods: only the part above ₹50L", () => {
    const e = expectedTds(inv({ nature: "goods_purchase", taxable: R(10_00_000) }), { creditedBefore: R(45_00_000), deductedBaseBefore: 0 }, ok);
    expect(e).toMatchObject({ base: R(5_00_000), tds: R(500) });
  });
  test("goods: already above ₹50L → whole bill", () => {
    expect(expectedTds(inv({ nature: "goods_purchase", taxable: R(2_00_000) }), { creditedBefore: R(60_00_000), deductedBaseBefore: R(10_00_000) }, ok).base).toBe(R(2_00_000));
  });
});

describe("payee status", () => {
  test("no PAN → 20%", () => expect(expectedTds(inv(), fresh, { panValid: false }).tds).toBe(R(20_000)));
  test("no PAN on goods purchase → 5% floor, still only above ₹50L", () => {
    expect(expectedTds(inv({ nature: "goods_purchase", taxable: R(10_00_000) }), { creditedBefore: R(45_00_000), deductedBaseBefore: 0 }, { panValid: false }).tds).toBe(R(25_000));
  });
  const cert = { id: "F128-001", rateBps: 100, validFrom: "2026-04-01", validTo: "2027-03-31", limit: R(5_00_000), consumedBefore: 0 };
  test("valid lower-deduction certificate → 1%", () => expect(expectedTds(inv(), fresh, { panValid: true, lowerCertificate: cert }).tds).toBe(R(1000)));
  test("certificate expired → normal rate", () => expect(expectedTds(inv({ creditDate: "2027-04-02" }), fresh, { panValid: true, lowerCertificate: cert }).rateBps).toBe(1000));
  test("certificate limit exhausted → normal rate", () => {
    expect(expectedTds(inv(), fresh, { panValid: true, lowerCertificate: { ...cert, consumedBefore: R(4_50_000) } }).rateBps).toBe(1000);
  });
  test("below threshold, certificate irrelevant", () => expect(expectedTds(inv({ taxable: R(10_000) }), fresh, { panValid: true, lowerCertificate: cert }).tds).toBe(0));
});

describe("money helpers", () => {
  test("parseRupees exact", () => {
    expect(parseRupees("₹1,23,456.78")).toBe(12_345_678);
    expect(parseRupees("1.5")).toBe(150);
    expect(() => parseRupees("12.345")).toThrow();
  });
  test("roundToRupee half-up", () => {
    expect(roundToRupee(150)).toBe(200);
    expect(roundToRupee(149)).toBe(100);
  });
});
