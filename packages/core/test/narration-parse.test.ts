import { describe, expect, test } from "bun:test";
import { generateWorld } from "../../synth/src/generate.ts";
import {
  identifyPayer,
  normaliseName,
  parseNarration,
  type Identity,
  type NarrationRail,
} from "../src/recon/narration.ts";

/* ------------------------------ generated worlds ----------------------------- */

const SEEDS = [1, 2, 3, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110];

type WrongIdentity = {
  seed: number;
  receiptId: string;
  narration: string;
  fragment: string | null;
  identity: Identity;
  truthCustomerId: string | null;
};

type FalseInvoiceRef = {
  seed: number;
  receiptId: string;
  narration: string;
  ref: string;
  truthInvoiceIds: string[];
};

type Metrics = {
  worlds: number;
  bankReceipts: number;
  knownBankReceipts: number;
  strangerBankReceipts: number;
  strongTotal: number;
  strongCorrect: number;
  strongWrong: WrongIdentity[];
  weakTotal: number;
  weakCorrect: number;
  weakWrong: WrongIdentity[];
  strangerIdentified: WrongIdentity[];
  ambiguousCount: number;
  noneOnKnown: number;
  missingPayer: number;
  railCorrect: number;
  referenceCorrect: number;
  falseInvoiceRefs: FalseInvoiceRef[];
  invoiceReceiptsWithRefs: number;
  invoiceReceiptsAllFound: number;
  invoiceRefsExpected: number;
  invoiceRefsFound: number;
};

const normalisedTokens = (s: string): string[] =>
  s
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);

/**
 * Truth invoice ids whose reference is visibly present in the narration, judged independently
 * of parseNarration: the 4-digit serial of the invoice appears as a standalone token (which
 * covers "INV 1043", "1043,1051", "PAYMENT INV 2026 1043", "INV-2026-1043") or the glued
 * "INV1043" token appears.
 */
const truthInvoiceIdsVisibleInNarration = (narration: string, truthIds: readonly string[]): string[] => {
  const tokens = new Set(normalisedTokens(narration));
  return truthIds.filter((id) => {
    const serial = id.replace(/[^0-9]/g, "").slice(-4);
    return tokens.has(serial) || tokens.has(`INV${serial}`);
  });
};

const evaluateWorlds = (): Metrics => {
  const metrics: Metrics = {
    worlds: 0,
    bankReceipts: 0,
    knownBankReceipts: 0,
    strangerBankReceipts: 0,
    strongTotal: 0,
    strongCorrect: 0,
    strongWrong: [],
    weakTotal: 0,
    weakCorrect: 0,
    weakWrong: [],
    strangerIdentified: [],
    ambiguousCount: 0,
    noneOnKnown: 0,
    missingPayer: 0,
    railCorrect: 0,
    referenceCorrect: 0,
    falseInvoiceRefs: [],
    invoiceReceiptsWithRefs: 0,
    invoiceReceiptsAllFound: 0,
    invoiceRefsExpected: 0,
    invoiceRefsFound: 0,
  };

  for (const seed of SEEDS) {
    const { world, key } = generateWorld(seed);
    metrics.worlds += 1;
    const knownInvoiceIds = new Set(world.invoices.map((inv) => inv.id));
    const truthByReceipt = new Map(key.allocations.map((alloc) => [alloc.receiptId, alloc]));

    for (const receipt of world.receipts) {
      if (receipt.rail === "razorpay") {
        continue;
      }
      metrics.bankReceipts += 1;
      const truth = truthByReceipt.get(receipt.id);
      expect(truth).toBeDefined();
      if (!truth) {
        continue;
      }
      const truthCustomer = truth.customerId;
      const truthInvoiceIds = truth.lines.map((line) => line.invoiceId);
      if (truthCustomer === null) {
        metrics.strangerBankReceipts += 1;
      } else {
        metrics.knownBankReceipts += 1;
      }

      const parsed = parseNarration(receipt.narration, knownInvoiceIds);
      const identity = identifyPayer(parsed.payerFragment, world.customers);

      if (parsed.payerFragment === null) {
        metrics.missingPayer += 1;
      }
      if (parsed.rail === receipt.rail) {
        metrics.railCorrect += 1;
      }
      if (parsed.reference === receipt.reference) {
        metrics.referenceCorrect += 1;
      }

      const wrongCase: WrongIdentity = {
        seed,
        receiptId: receipt.id,
        narration: receipt.narration,
        fragment: parsed.payerFragment,
        identity,
        truthCustomerId: truthCustomer,
      };

      if (identity.strength === "strong") {
        metrics.strongTotal += 1;
        if (truthCustomer !== null && identity.customerId === truthCustomer) {
          metrics.strongCorrect += 1;
        } else {
          metrics.strongWrong.push(wrongCase);
        }
      } else if (identity.strength === "weak") {
        metrics.weakTotal += 1;
        if (truthCustomer !== null && identity.customerId === truthCustomer) {
          metrics.weakCorrect += 1;
        } else {
          metrics.weakWrong.push(wrongCase);
        }
      } else if (identity.strength === "ambiguous") {
        metrics.ambiguousCount += 1;
      } else if (truthCustomer !== null) {
        metrics.noneOnKnown += 1;
      }

      if (truthCustomer === null && (identity.strength === "strong" || identity.strength === "weak")) {
        metrics.strangerIdentified.push(wrongCase);
      }

      for (const ref of parsed.invoiceRefs) {
        if (!truthInvoiceIds.includes(ref)) {
          metrics.falseInvoiceRefs.push({
            seed,
            receiptId: receipt.id,
            narration: receipt.narration,
            ref,
            truthInvoiceIds,
          });
        }
      }

      const expected = truthInvoiceIdsVisibleInNarration(receipt.narration, truthInvoiceIds);
      if (expected.length > 0) {
        metrics.invoiceReceiptsWithRefs += 1;
        let allFound = true;
        for (const id of expected) {
          metrics.invoiceRefsExpected += 1;
          if (parsed.invoiceRefs.includes(id)) {
            metrics.invoiceRefsFound += 1;
          } else {
            allFound = false;
          }
        }
        if (allFound) {
          metrics.invoiceReceiptsAllFound += 1;
        }
      }
    }
  }

  return metrics;
};

describe("narration parsing and payer identity over generated worlds", () => {
  test("meets precision, recall, reference and invoice-reference gates", () => {
    const m = evaluateWorlds();

    const strongPrecision = m.strongTotal > 0 ? m.strongCorrect / m.strongTotal : 1;
    const weakPrecision = m.weakTotal > 0 ? m.weakCorrect / m.weakTotal : 1;
    const definitiveTotal = m.strongTotal + m.weakTotal;
    const combinedPrecision = definitiveTotal > 0 ? (m.strongCorrect + m.weakCorrect) / definitiveTotal : 1;
    const strongRecall = m.knownBankReceipts > 0 ? m.strongCorrect / m.knownBankReceipts : 1;
    const referenceAccuracy = m.bankReceipts > 0 ? m.referenceCorrect / m.bankReceipts : 1;
    const railAccuracy = m.bankReceipts > 0 ? m.railCorrect / m.bankReceipts : 1;
    const invoiceRecallReceipts =
      m.invoiceReceiptsWithRefs > 0 ? m.invoiceReceiptsAllFound / m.invoiceReceiptsWithRefs : 1;
    const invoiceRecallIds = m.invoiceRefsExpected > 0 ? m.invoiceRefsFound / m.invoiceRefsExpected : 1;

    const pct = (x: number): string => `${(x * 100).toFixed(2)}%`;
    console.log(
      [
        `[narration] worlds=${m.worlds} bankReceipts=${m.bankReceipts} known=${m.knownBankReceipts} strangers=${m.strangerBankReceipts}`,
        `[narration] strong: precision=${pct(strongPrecision)} (${m.strongCorrect}/${m.strongTotal}) recall=${pct(strongRecall)} (${m.strongCorrect}/${m.knownBankReceipts}) wrong=${m.strongWrong.length}`,
        `[narration] weak: precision=${pct(weakPrecision)} (${m.weakCorrect}/${m.weakTotal}) | combined strong+weak precision=${pct(combinedPrecision)} (${m.strongCorrect + m.weakCorrect}/${definitiveTotal})`,
        `[narration] weak=${m.weakTotal} ambiguous=${m.ambiguousCount} noneOnKnown=${m.noneOnKnown} missingPayer=${m.missingPayer} strangersStrongOrWeak=${m.strangerIdentified.length}`,
        `[narration] reference=${pct(referenceAccuracy)} (${m.referenceCorrect}/${m.bankReceipts}) rail=${pct(railAccuracy)} (${m.railCorrect}/${m.bankReceipts})`,
        `[narration] invoiceRefs: false=${m.falseInvoiceRefs.length} recallReceipts=${pct(invoiceRecallReceipts)} (${m.invoiceReceiptsAllFound}/${m.invoiceReceiptsWithRefs}) recallIds=${pct(invoiceRecallIds)} (${m.invoiceRefsFound}/${m.invoiceRefsExpected})`,
      ].join("\n"),
    );

    // Strong identities must never be wrong, and strangers must never be identified.
    expect(m.strongWrong).toEqual([]);
    expect(strongPrecision).toBe(1);
    expect(m.strangerIdentified).toEqual([]);
    expect(m.strangerBankReceipts).toBeGreaterThan(0);

    // Weak precision must be >= 98% (both weak-only and combined strong+weak).
    expect(m.weakTotal).toBeGreaterThan(0);
    expect(weakPrecision).toBeGreaterThanOrEqual(0.98);
    expect(combinedPrecision).toBeGreaterThanOrEqual(0.98);

    // Strong recall over known-customer bank receipts must be >= 80%.
    expect(strongRecall).toBeGreaterThanOrEqual(0.8);

    // Reference extraction must match receipt.reference for >= 98% of bank receipts.
    expect(referenceAccuracy).toBeGreaterThanOrEqual(0.98);
    expect(railAccuracy).toBeGreaterThanOrEqual(0.98);

    // Every returned invoice ref must belong to the truth allocation; report recall.
    expect(m.falseInvoiceRefs).toEqual([]);
    expect(m.invoiceReceiptsWithRefs).toBeGreaterThan(0);
    expect(invoiceRecallReceipts).toBeGreaterThanOrEqual(0.95);
  }, 60_000);
});

/* --------------------------------- normaliseName ---------------------------- */

describe("normaliseName", () => {
  test("uppercases, spells & as AND, strips punctuation and collapses spaces", () => {
    expect(normaliseName("  acme   industries  ")).toBe("ACME INDUSTRIES");
    expect(normaliseName("R&D Systems (India) Pvt. Ltd.")).toBe("R AND D SYSTEMS");
    expect(normaliseName("A & B Trading Co")).toBe("A AND B TRADING CO");
    expect(normaliseName("Smith & Sons, LLP")).toBe("SMITH AND SONS");
  });

  test("drops trailing legal suffixes", () => {
    expect(normaliseName("Acme Industries Pvt Ltd")).toBe("ACME INDUSTRIES");
    expect(normaliseName("Acme Industries Pvt. Ltd.")).toBe("ACME INDUSTRIES");
    expect(normaliseName("Acme Industries Private Limited")).toBe("ACME INDUSTRIES");
    expect(normaliseName("Acme Industries P Ltd")).toBe("ACME INDUSTRIES");
    expect(normaliseName("Acme Industries Limited")).toBe("ACME INDUSTRIES");
    expect(normaliseName("Acme Industries Ltd")).toBe("ACME INDUSTRIES");
    expect(normaliseName("Acme Industries LLP")).toBe("ACME INDUSTRIES");
    expect(normaliseName("Acme Industries India Private Limited")).toBe("ACME INDUSTRIES");
    expect(normaliseName("Orchid Software Labs Limited")).toBe("ORCHID SOFTWARE LABS");
    expect(normaliseName("Western Ghats Realty LLP")).toBe("WESTERN GHATS REALTY");
  });

  test("keeps non-suffix words and empty input", () => {
    expect(normaliseName("India Cements Limited")).toBe("INDIA CEMENTS");
    expect(normaliseName("Acme Industries & Co")).toBe("ACME INDUSTRIES AND CO");
    expect(normaliseName("")).toBe("");
    expect(normaliseName("   ")).toBe("");
  });
});

/* ------------------------------ identifyPayer ------------------------------- */

const CUSTOMERS = [
  {
    id: "C1",
    name: "Acme Industries Private Limited",
    aliases: ["Acme Industries Pvt Ltd", "ACME INDUSTRIES", "ACME"],
  },
  {
    id: "C2",
    name: "Ganga Textiles Private Limited",
    aliases: ["Ganga Textiles Pvt Ltd", "GANGA TEXTILES", "GANGA"],
  },
  {
    id: "C3",
    name: "Orchid Software Labs Limited",
    aliases: ["Orchid Software Labs Pvt Ltd", "ORCHID SOFTWARE LABS", "ORCHID"],
  },
  { id: "C4", name: "R&D Systems (India) Pvt. Ltd.", aliases: [] },
  { id: "C5", name: "Alpha Tech Solutions Pvt Ltd", aliases: [] },
  { id: "C6", name: "Alpha Textiles Pvt Ltd", aliases: [] },
  { id: "C7", name: "Zephyr Systems Limited", aliases: ["ZED", "Zephyr Tech Pvt Ltd"] },
] as const;

describe("identifyPayer - strong matches", () => {
  test("accepts token prefixes, space-stripped names and suffix residue", () => {
    const strongCases: [string, string][] = [
      ["ACME INDUSTRIES PVT LTD", "C1"],
      ["ACME INDUSTRIES PRIVATE LIMITED", "C1"],
      ["ACME INDUSTRI", "C1"],
      ["ACMEINDUSTRIES", "C1"],
      ["ACME INDUSTRIES PV", "C1"],
      ["ACME INDUS", "C1"],
      ["ACME INDUSTRIES PRI", "C1"],
      ["ACME INDUSTRIES LIM", "C1"],
      ["ACME INDUSTRIES P LT", "C1"],
      ["ACME INDUSTRIES PVT. LTD.", "C1"],
      ["GANGA TEX", "C2"],
      ["GANGA TE", "C2"],
      ["ORCHID SOFTWARE LA", "C3"],
      ["ORCHID SOFTWARE LABS L", "C3"],
      ["ORCHIDSOFT", "C3"],
      ["R D SYSTEMS", "C4"],
      ["RD SYSTEMS", "C4"],
      ["R AND D SYSTEMS", "C4"],
      ["R&D SYSTEMS", "C4"],
      ["RDSYSTEMS", "C4"],
      ["ZEPHYR TECH", "C7"],
    ];
    for (const [fragment, id] of strongCases) {
      const result = identifyPayer(fragment, CUSTOMERS);
      expect(result.strength).toBe("strong");
      expect(result.customerId).toBe(id);
      expect(result.candidates).toEqual([id]);
    }
  });

  test("single-token names with >= 10 normalised characters count as strong", () => {
    const result = identifyPayer("ORCHIDSOFTW", CUSTOMERS);
    expect(result.strength).toBe("strong");
    expect(result.customerId).toBe("C3");
    // "ORCHIDSOFTW" is 11 characters but only a compact prefix of ORCHID SOFTWARE LABS.
    expect(identifyPayer("ORCHIDSOFT", CUSTOMERS).strength).toBe("strong"); // 10 chars
    expect(identifyPayer("ORCHIDSOF", CUSTOMERS).strength).toBe("weak"); // 9 chars
  });
});

describe("identifyPayer - weak matches", () => {
  test("single short token or short no-space fragment is weak, not strong", () => {
    const weakCases: [string, string][] = [
      ["ORCHID", "C3"],
      ["ACME", "C1"],
      ["ACMEIN", "C1"],
      ["GANGA", "C2"],
      ["ORCHIDSOF", "C3"],
      ["ZEPHYR", "C7"],
    ];
    for (const [fragment, id] of weakCases) {
      const result = identifyPayer(fragment, CUSTOMERS);
      expect(result.strength).toBe("weak");
      expect(result.customerId).toBe(id);
      expect(result.candidates).toEqual([id]);
    }
  });
});

describe("identifyPayer - none, look-alikes and ambiguous", () => {
  test("look-alike strangers are never identified", () => {
    for (const fragment of [
      "ORCHID ENTERPRISES",
      "ORCHIDENTERPRISES",
      "GANGA TRADING CO",
      "GANGATRADINGCO",
      "ACME FINANCE",
      "ACME INDUSTRY",
      "ACME INDUSTRIES ENTERPRISES",
      "ORCHID SOFTWARE LABS EXTRA",
      "ORCHID S LABS",
      "TAPTI TRADING CO",
    ]) {
      const result = identifyPayer(fragment, CUSTOMERS);
      expect(result.strength).toBe("none");
      expect(result.customerId).toBeNull();
      expect(result.candidates).toEqual([]);
    }
  });

  test("returns ambiguous when two or more customers are compatible", () => {
    const alpha = identifyPayer("ALPHA", CUSTOMERS);
    expect(alpha.strength).toBe("ambiguous");
    expect(alpha.customerId).toBeNull();
    expect(alpha.candidates).toEqual(["C5", "C6"]);

    const alphaT = identifyPayer("ALPHA T", CUSTOMERS);
    expect(alphaT.strength).toBe("ambiguous");
    expect(alphaT.candidates).toEqual(["C5", "C6"]);

    expect(identifyPayer("ALPHA TECH", CUSTOMERS).customerId).toBe("C5");
    expect(identifyPayer("ALPHA TECH", CUSTOMERS).strength).toBe("strong");
    expect(identifyPayer("ALPHA TEXTILES", CUSTOMERS).customerId).toBe("C6");
    expect(identifyPayer("ALPHA TEXTILES", CUSTOMERS).strength).toBe("strong");
  });

  test("one-token aliases are never used, multi-token aliases are full-name variants", () => {
    // "ZED" is a 1-token alias of Zephyr Systems; it must not identify the customer.
    const zed = identifyPayer("ZED", CUSTOMERS);
    expect(zed.strength).toBe("none");
    expect(zed.customerId).toBeNull();

    // "Zephyr Tech" is a 2-token alias variant and may match strongly.
    const zephyrTech = identifyPayer("ZEPHYR TECH", CUSTOMERS);
    expect(zephyrTech.strength).toBe("strong");
    expect(zephyrTech.customerId).toBe("C7");
  });

  test("handles null, empty and punctuation-only fragments", () => {
    expect(identifyPayer(null, CUSTOMERS).strength).toBe("none");
    expect(identifyPayer("", CUSTOMERS).strength).toBe("none");
    expect(identifyPayer("   ", CUSTOMERS).strength).toBe("none");
    expect(identifyPayer("---", CUSTOMERS).strength).toBe("none");
  });

  test("respects the given customer list order and ids", () => {
    const custom = [
      { id: "X9", name: "Nova Foods Private Limited", aliases: [] },
      { id: "X1", name: "Nova Pharma Limited", aliases: [] },
    ];
    const amb = identifyPayer("NOVA", custom);
    expect(amb.strength).toBe("ambiguous");
    expect(amb.candidates).toEqual(["X9", "X1"]);
    expect(identifyPayer("NOVA FOODS", custom).customerId).toBe("X9");
    expect(identifyPayer("NOVA FOODS", custom).strength).toBe("strong");
  });
});

/* --------------------------------- parseNarration --------------------------- */

const KNOWN = new Set([
  "INV-2026-1043",
  "INV-2026-1051",
  "INV-2026-1060",
  "INV-2026-1010",
  "INV-2026-1234",
  "INV-2026-2026",
  "INV-2026-0104",
]);

type FormatCase = {
  name: string;
  narration: string;
  rail: NarrationRail;
  reference: string | null;
  payer: string | null;
  vpa: string | null;
  invoices: string[];
};

const FORMAT_CASES: FormatCase[] = [
  {
    name: "HDFC NEFT",
    narration: "NEFT CR-ICIC0000104-ACME INDUSTRIES PVT LTD-INV 1043 10-ICICN52026061512345678",
    rail: "neft",
    reference: "ICICN52026061512345678",
    payer: "ACME INDUSTRIES PVT LTD",
    vpa: null,
    invoices: ["INV-2026-1043"],
  },
  {
    name: "HDFC RTGS",
    narration: "RTGS CR-UTIB0000123-ACME INDUSTRIES PVT LTD-INV-2026-1051-UTIBR52026061512345678",
    rail: "rtgs",
    reference: "UTIBR52026061512345678",
    payer: "ACME INDUSTRIES PVT LTD",
    vpa: null,
    invoices: ["INV-2026-1051"],
  },
  {
    name: "HDFC IMPS",
    narration: "IMPS-ICIC0000104-ACME INDUSTRIES PVT LTD-INV 1043-612345678901",
    rail: "imps",
    reference: "612345678901",
    payer: "ACME INDUSTRIES PVT LTD",
    vpa: null,
    invoices: ["INV-2026-1043"],
  },
  {
    name: "HDFC UPI",
    narration: "UPI-ACME INDUSTRIES PVT LTD-acme@okhdfcbank-612345678901-PAYMENT FOR",
    rail: "upi",
    reference: "612345678901",
    payer: "ACME INDUSTRIES PVT LTD",
    vpa: "acme@okhdfcbank",
    invoices: [],
  },
  {
    name: "HDFC cheque",
    narration: "CLG/ACME INDUSTRIES PVT LTD/000123/ICIC",
    rail: "cheque",
    reference: "000123",
    payer: "ACME INDUSTRIES PVT LTD",
    vpa: null,
    invoices: [],
  },
  {
    name: "ICICI NEFT",
    narration: "NEFT-ICICN52026061512345678-ACME INDUSTRI/INV 1043 1051",
    rail: "neft",
    reference: "ICICN52026061512345678",
    payer: "ACME INDUSTRI",
    vpa: null,
    invoices: ["INV-2026-1043", "INV-2026-1051"],
  },
  {
    name: "ICICI RTGS",
    narration: "RTGS-UTIBR52026061512345678-ACME INDUSTRIES PV/INV 1043 1051",
    rail: "rtgs",
    reference: "UTIBR52026061512345678",
    payer: "ACME INDUSTRIES PV",
    vpa: null,
    invoices: ["INV-2026-1043", "INV-2026-1051"],
  },
  {
    name: "ICICI IMPS",
    narration: "IMPS/P2A/612345678901/ACME INDUSTRIES PVT/INV 1043 1051 1060",
    rail: "imps",
    reference: "612345678901",
    payer: "ACME INDUSTRIES PVT",
    vpa: null,
    invoices: ["INV-2026-1043", "INV-2026-1051", "INV-2026-1060"],
  },
  {
    name: "ICICI UPI",
    narration: "UPI/612345678901/ACME INDUS/acme@icici/Payment fo",
    rail: "upi",
    reference: "612345678901",
    payer: "ACME INDUS",
    vpa: "acme@icici",
    invoices: [],
  },
  {
    name: "ICICI cheque",
    narration: "CHQ DEP 000123 ACME INDUSTRIES PRIVATE LIMITED",
    rail: "cheque",
    reference: "000123",
    payer: "ACME INDUSTRIES PRIVATE LIMITED",
    vpa: null,
    invoices: [],
  },
  {
    name: "SBI NEFT",
    narration: "BY TRANSFER-NEFT*ICIC0000104*ICICN52026061512345678*ACME IND",
    rail: "neft",
    reference: "ICICN52026061512345678",
    payer: "ACME IND",
    vpa: null,
    invoices: [],
  },
  {
    name: "SBI RTGS",
    narration: "BY TRANSFER-RTGS*UTIB0000123*UTIBR52026061512345678*ACME INDUSTRI",
    rail: "rtgs",
    reference: "UTIBR52026061512345678",
    payer: "ACME INDUSTRI",
    vpa: null,
    invoices: [],
  },
  {
    name: "SBI IMPS",
    narration: "BY TRANSFER-IMPS*612345678901*ACME INDUSTRIES PVT LTD*INV 1043 10",
    rail: "imps",
    reference: "612345678901",
    payer: "ACME INDUSTRIES PVT LTD",
    vpa: null,
    invoices: ["INV-2026-1043"],
  },
  {
    name: "SBI UPI",
    narration: "BY TRANSFER-UPI*612345678901*ACME INDUSTRIES PVT*PAYMENT FO",
    rail: "upi",
    reference: "612345678901",
    payer: "ACME INDUSTRIES PVT",
    vpa: null,
    invoices: [],
  },
  {
    name: "SBI cheque",
    narration: "BY CLEARING-CHQ 000123-ACME INDUSTRIES PRIVATE LIMITED",
    rail: "cheque",
    reference: "000123",
    payer: "ACME INDUSTRIES PRIVATE LIMITED",
    vpa: null,
    invoices: [],
  },
  {
    name: "Axis NEFT",
    narration: "NEFT/ICICN52026061512345678/ACME INDUSTRIES/ICIC/INV 1043",
    rail: "neft",
    reference: "ICICN52026061512345678",
    payer: "ACME INDUSTRIES",
    vpa: null,
    invoices: ["INV-2026-1043"],
  },
  {
    name: "Axis RTGS",
    narration: "RTGS/UTIBR52026061512345678/ACME INDUSTRIES PVT/UTIB/INV 1043",
    rail: "rtgs",
    reference: "UTIBR52026061512345678",
    payer: "ACME INDUSTRIES PVT",
    vpa: null,
    invoices: ["INV-2026-1043"],
  },
  {
    name: "Axis IMPS",
    narration: "IMPS/P2A/612345678901/ACME INDUSTRIES PVT/ICIC/INV 1043 1051",
    rail: "imps",
    reference: "612345678901",
    payer: "ACME INDUSTRIES PVT",
    vpa: null,
    invoices: ["INV-2026-1043", "INV-2026-1051"],
  },
  {
    name: "Axis UPI",
    narration: "UPI/612345678901/ACME INDUSTRI/acme@icici/Payment for /",
    rail: "upi",
    reference: "612345678901",
    payer: "ACME INDUSTRI",
    vpa: "acme@icici",
    invoices: [],
  },
  {
    name: "Axis cheque",
    narration: "CHQ DEP/000123/ACME INDUSTRIES PRIVATE LIMITED",
    rail: "cheque",
    reference: "000123",
    payer: "ACME INDUSTRIES PRIVATE LIMITED",
    vpa: null,
    invoices: [],
  },
  {
    name: "Kotak NEFT",
    narration: "NEFT-ACME INDUSTRIES PVT LTD-INV 1043 105-ICICN52026061512345678",
    rail: "neft",
    reference: "ICICN52026061512345678",
    payer: "ACME INDUSTRIES PVT LTD",
    vpa: null,
    invoices: ["INV-2026-1043"],
  },
  {
    name: "Kotak RTGS",
    narration: "RTGS-ACME INDUSTRIES PRIVATE LIMITED-UTIBR52026061512345678",
    rail: "rtgs",
    reference: "UTIBR52026061512345678",
    payer: "ACME INDUSTRIES PRIVATE LIMITED",
    vpa: null,
    invoices: [],
  },
  {
    name: "Kotak IMPS",
    narration: "IMPS-612345678901-ACME INDUSTRIES PVT LTD-INV 1043 1051",
    rail: "imps",
    reference: "612345678901",
    payer: "ACME INDUSTRIES PVT LTD",
    vpa: null,
    invoices: ["INV-2026-1043", "INV-2026-1051"],
  },
  {
    name: "Kotak UPI",
    narration: "UPI-ACME INDUSTRIES PVT-acme@kmbl-612345678901-INV 1043",
    rail: "upi",
    reference: "612345678901",
    payer: "ACME INDUSTRIES PVT",
    vpa: "acme@kmbl",
    invoices: ["INV-2026-1043"],
  },
  {
    name: "Kotak cheque",
    narration: "CHQ DEP-000123-ACME INDUSTRIES PRIVATE LIMITED",
    rail: "cheque",
    reference: "000123",
    payer: "ACME INDUSTRIES PRIVATE LIMITED",
    vpa: null,
    invoices: [],
  },
  {
    name: "Bank of Baroda NEFT",
    narration: "NEFT/ICIC0000104/ICICN52026061512345678/ACME INDUSTRIES/INV 1043",
    rail: "neft",
    reference: "ICICN52026061512345678",
    payer: "ACME INDUSTRIES",
    vpa: null,
    invoices: ["INV-2026-1043"],
  },
  {
    name: "Bank of Baroda RTGS",
    narration: "RTGS/UTIB0000123/UTIBR52026061512345678/ACME INDUSTRIES PVT/INV 1043",
    rail: "rtgs",
    reference: "UTIBR52026061512345678",
    payer: "ACME INDUSTRIES PVT",
    vpa: null,
    invoices: ["INV-2026-1043"],
  },
  {
    name: "Bank of Baroda IMPS",
    narration: "IMPS/612345678901/ACME INDUSTRIES PVT LTD/INV 1043 105",
    rail: "imps",
    reference: "612345678901",
    payer: "ACME INDUSTRIES PVT LTD",
    vpa: null,
    invoices: ["INV-2026-1043"],
  },
  {
    name: "Bank of Baroda UPI",
    narration: "UPI/acme@barodampay/612345678901/ACME INDUSTRIES PVT/INV 1043",
    rail: "upi",
    reference: "612345678901",
    payer: "ACME INDUSTRIES PVT",
    vpa: "acme@barodampay",
    invoices: ["INV-2026-1043"],
  },
  {
    name: "PNB NEFT",
    narration: "NEFT-ICIC0000104-ICICN52026061512345678-ACME INDUSTRIES/INV 1043",
    rail: "neft",
    reference: "ICICN52026061512345678",
    payer: "ACME INDUSTRIES",
    vpa: null,
    invoices: ["INV-2026-1043"],
  },
  {
    name: "PNB IMPS",
    narration: "IMPS/ICIC0000104/612345678901/ACME INDUSTRIES PVT/INV 1043 105",
    rail: "imps",
    reference: "612345678901",
    payer: "ACME INDUSTRIES PVT",
    vpa: null,
    invoices: ["INV-2026-1043"],
  },
  {
    name: "PNB UPI",
    narration: "UPI-612345678901-ACME INDUST-acme@okpnb-INV 1043 10",
    rail: "upi",
    reference: "612345678901",
    payer: "ACME INDUST",
    vpa: "acme@okpnb",
    invoices: ["INV-2026-1043"],
  },
  {
    name: "PNB cheque",
    narration: "CLG/ACME INDUSTRIES PRIVATE LIMITED/000123/ICIC",
    rail: "cheque",
    reference: "000123",
    payer: "ACME INDUSTRIES PRIVATE LIMITED",
    vpa: null,
    invoices: [],
  },
  {
    name: "Razorpay settlement",
    narration: "RAZORPAY SETTLEMENT 20260615",
    rail: "razorpay",
    reference: null,
    payer: null,
    vpa: null,
    invoices: [],
  },
];

describe("parseNarration - bank formats", () => {
  for (const c of FORMAT_CASES) {
    test(c.name, () => {
      const parsed = parseNarration(c.narration, KNOWN);
      expect(parsed.rail).toBe(c.rail);
      expect(parsed.reference).toBe(c.reference);
      expect(parsed.payerFragment).toBe(c.payer);
      expect(parsed.vpa).toBe(c.vpa);
      expect(parsed.invoiceRefs).toEqual(c.invoices);
    });
  }

  test("empty narration yields nulls and no refs", () => {
    expect(parseNarration("   ", KNOWN)).toEqual({
      rail: null,
      reference: null,
      payerFragment: null,
      invoiceRefs: [],
      vpa: null,
    });
  });

  test("VPA is lowercased and never leaks into the payer fragment", () => {
    const parsed = parseNarration("UPI-rajhans.steel@PNB-612345678901-RAJHANS STEEL", KNOWN);
    expect(parsed.vpa).toBe("rajhans.steel@pnb");
    expect(parsed.payerFragment).toBe("RAJHANS STEEL");
    expect(parsed.reference).toBe("612345678901");
  });
});

describe("parseNarration - invoice reference rules", () => {
  const refs = (narration: string, known: ReadonlySet<string> = KNOWN): string[] =>
    parseNarration(narration, known).invoiceRefs;

  test("recognises full ids, INV + tail, glued INV1043 and payment-prefixed forms", () => {
    expect(refs("NEFT-ICICN52026061512345678-ACME/PAYMENT INV-2026-1043")).toEqual(["INV-2026-1043"]);
    expect(refs("NEFT-ICICN52026061512345678-ACME/INV 1043")).toEqual(["INV-2026-1043"]);
    expect(refs("NEFT-ICICN52026061512345678-ACME/INV1043")).toEqual(["INV-2026-1043"]);
    expect(refs("NEFT-ICICN52026061512345678-ACME/INV-1043")).toEqual(["INV-2026-1043"]);
    expect(refs("NEFT-ICICN52026061512345678-ACME/PAYMENT INV 2026 1051")).toEqual(["INV-2026-1051"]);
    expect(refs("NEFT CR-ICIC0000104-ACME INDUSTRIES PVT LTD-PAYMENT INV-2026-1043-HDFCN52026061512345678")).toEqual([
      "INV-2026-1043",
    ]);
  });

  test("recognises comma- and space-separated bare tails inside a remark section", () => {
    expect(refs("IMPS/P2A/612345678901/ACME INDUSTRIES/1043,1051")).toEqual(["INV-2026-1043", "INV-2026-1051"]);
    expect(refs("IMPS/P2A/612345678901/ACME INDUSTRIES/1043 1051")).toEqual(["INV-2026-1043", "INV-2026-1051"]);
    expect(refs("NEFT-ACME INDUSTRIES-INV 1043 1051-ICICN52026061512345678")).toEqual([
      "INV-2026-1043",
      "INV-2026-1051",
    ]);
    expect(refs("NEFT-ACME INDUSTRIES-1051-ICICN52026061512345678")).toEqual(["INV-2026-1051"]);
  });

  test("a truncated last token never becomes an invoice", () => {
    // "10" must not expand to known INV-2026-1010.
    expect(refs("NEFT CR-ICIC0000104-ACME INDUSTRIES PVT LTD-INV 1043 10-ICICN52026061512345678")).toEqual([
      "INV-2026-1043",
    ]);
    expect(refs("NEFT-ICICN52026061512345678-ACME/INV 1043 10")).toEqual(["INV-2026-1043"]);
    expect(refs("NEFT-ACME/PAYMENT INV 20")).toEqual([]);
    expect(refs("NEFT-ACME/INV 2")).toEqual([]);
    expect(refs("NEFT-ACME/INV 9999")).toEqual([]);
  });

  test("only invoice ids present in knownInvoiceIds are returned", () => {
    const small = new Set(["INV-2026-1043"]);
    expect(refs("IMPS/P2A/612345678901/ACME INDUSTRIES/1043 1051", small)).toEqual(["INV-2026-1043"]);
    expect(refs("NEFT-ACME/INV 9999", small)).toEqual([]);
    expect(refs("NEFT-ACME/INV 1043", new Set<string>())).toEqual([]);
  });

  test("never takes digits out of UTR, RRN, IFSC, VPA or a calendar date", () => {
    // RRN 104310511234 contains invoice tails 1043, 1051 and 1234 as substrings.
    expect(refs("IMPS/P2A/104310511234/ACME INDUSTRIES/PAYMENT")).toEqual([]);
    // UTR contains 1043-like and date-like digit runs; IFSC ICIC0000104 contains 0104.
    expect(refs("NEFT CR-ICIC0000104-ACME INDUSTRIES-INV 1234-ICICN520260615104312345678")).toEqual([
      "INV-2026-1234",
    ]);
    expect(refs("NEFT CR-ICIC0000104-ACME INDUSTRIES-ICICN520260615104312345678")).toEqual([]);
    // VPA with digits, e.g. acme1043@icici, is not an invoice reference.
    expect(refs("UPI/612345678901/ACME INDUSTRIES/acme1043@icici/PAYMENT")).toEqual([]);
    // Calendar date in the narration.
    expect(refs("NEFT-ACME INDUSTRIES/2026-06-15/PAYMENT")).toEqual([]);
    expect(refs("NEFT-ACME INDUSTRIES/20260615/PAYMENT")).toEqual([]);
  });

  test("a bare year in a truncated INV remark is not invoice serial 2026", () => {
    expect(refs("NEFT-ACME INDUSTRIES/PAYMENT INV 2026")).toEqual([]);
    expect(refs("NEFT-ACME INDUSTRIES/INV 2026")).toEqual([]);
    // But an explicit full id still resolves.
    expect(refs("NEFT-ACME INDUSTRIES/INV-2026-2026")).toEqual(["INV-2026-2026"]);
    expect(refs("NEFT-ACME INDUSTRIES/INV 2026 2026")).toEqual(["INV-2026-2026"]);
    // And "INV 2026 1043" resolves the serial, never the year.
    expect(refs("NEFT-ACME INDUSTRIES/INV 2026 1043")).toEqual(["INV-2026-1043"]);
  });

  test("bare tails outside a remark section need an INV marker and stay out of the payer name", () => {
    // No payer/remark split and no INV marker before the payer: "NEFT-1043-ACME..." is not a remark.
    expect(refs("NEFT-1043-ACME INDUSTRIES-ICICN52026061512345678")).toEqual([]);
    // Digits inside the payer name are never invoice refs, even with an INV marker elsewhere.
    expect(refs("NEFT-ACME 1043 INDUSTRIES-INV 1051-ICICN52026061512345678")).toEqual(["INV-2026-1051"]);
  });

  test("deduplicates repeated invoice ids and preserves narration order", () => {
    expect(refs("IMPS/P2A/612345678901/ACME INDUSTRIES/INV 1051 1043 1051")).toEqual([
      "INV-2026-1051",
      "INV-2026-1043",
    ]);
  });
});
