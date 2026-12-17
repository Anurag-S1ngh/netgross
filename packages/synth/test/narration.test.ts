import { describe, expect, test } from "bun:test";
import { makeRng } from "../src/rng.ts";
import {
  extractPayerFragment,
  extractReference,
  FORMATS,
  narrationFor,
  narrate,
  normalisePayer,
  referenceFor,
  type BankFormat,
  type NarrationInput,
  type NarrationRail,
} from "../src/render/narration.ts";

const RAILS: readonly NarrationRail[] = ["neft", "rtgs", "imps", "upi", "cheque"];

const PAYERS = [
  "Acme Industries Private Limited",
  "R&D Systems (India) Pvt. Ltd.",
  "Shree Ganesh Traders",
  "Bharat Textiles & Exports Ltd.",
  "Sunrise Electricals LLP",
  "Deccan Infra Projects Limited",
] as const;

const REMARKS: readonly (string | null)[] = [
  "INV 1043 1051 1060",
  "Payment for invoice 1043",
  "KESAR ANALYTICS PVT",
  null,
  "Part payment against INV 2026-1043",
  "NEFT 1043",
];

const pad2 = (n: number): string => String(n).padStart(2, "0");

const SUFFIX_WORDS = ["PRIVATE", "PVT", "LIMITED", "LTD", "LLP", "P", "L", "INDIA"] as const;

/** Can `s` (no spaces) be the beginning of a concatenation of corporate-suffix words ("PVT L", "LL")? */
const isSuffixResidue = (s: string): boolean => {
  if (s.length === 0) {
    return true;
  }
  const seen = new Set<number>();
  const stack = [0];
  while (stack.length > 0) {
    const i = stack.pop()!;
    if (seen.has(i)) {
      continue;
    }
    seen.add(i);
    for (const w of SUFFIX_WORDS) {
      if (s.startsWith(w, i)) {
        if (i + w.length === s.length) {
          return true;
        }
        stack.push(i + w.length);
      } else if (i < s.length && w.startsWith(s.slice(i))) {
        return true; // `s` ends part-way through this suffix word
      }
    }
  }
  return false;
};

/**
 * Whether a normalised payer fragment from a narration is a plausible truncation of the
 * normalised original name:
 *  1. whole words in order, the last visible word possibly cut mid-word ("ACME INDUSTRI" vs
 *     "ACME INDUSTRIES");
 *  2. the full base name followed only by corporate-suffix material, complete or cut mid-suffix
 *     ("ACME INDUSTRIES PVT LT", "SUNRISE ELECTRICALS LL" — the original's suffix was dropped by
 *     normalisePayer, but the narration kept (part of) it);
 *  3. the same two checks with spaces removed ("ACMEINDUS", "ACMEINDUSTRIESPV"), which banks do.
 */
const prefixCompatible = (fragmentNorm: string, originalNorm: string): boolean => {
  const ft = fragmentNorm.split(" ").filter(Boolean);
  const ot = originalNorm.split(" ").filter(Boolean);
  if (ft.length === 0 || ot.length === 0) {
    return false;
  }
  // (1) Token-wise prefix.
  if (ft.length <= ot.length) {
    let wordsMatch = true;
    for (let i = 0; i < ft.length - 1; i++) {
      if (ft[i] !== ot[i]) {
        wordsMatch = false;
        break;
      }
    }
    const lastF = ft[ft.length - 1] ?? "";
    const lastO = ot[ft.length - 1] ?? "";
    if (wordsMatch && lastO.startsWith(lastF)) {
      return true;
    }
  }
  // (2) Base name + prefix of the suffix tail.
  const n = ot.length;
  if (ft.length >= n && ot.every((w, i) => ft[i] === w)) {
    const residue = ft.slice(n);
    const headOk = residue.slice(0, -1).every((w) => (SUFFIX_WORDS as readonly string[]).includes(w));
    const last = residue[residue.length - 1];
    if (headOk && (last === undefined || SUFFIX_WORDS.some((w) => w.startsWith(last)))) {
      return true;
    }
  }
  // (3) Space-stripped comparison.
  const oStripped = originalNorm.replaceAll(" ", "");
  const fStripped = fragmentNorm.replaceAll(" ", "");
  if (oStripped.startsWith(fStripped)) {
    return true;
  }
  return fStripped.startsWith(oStripped) && isSuffixResidue(fStripped.slice(oStripped.length));
};

describe("narrationFor across 500 seeded random inputs", () => {
  test("length within format limit, deterministic, reference recovered, payer prefix-compatible, full coverage", () => {
    const N = 500;
    let refOk = 0;
    let payerExtracted = 0;
    let payerOk = 0;
    const railsSeen = new Set<string>();
    const banksSeen = new Set<string>();
    const formatsSeen = new Set<string>();

    for (let i = 0; i < N; i++) {
      const seed = 1 + i * 7919;
      const setup = makeRng(seed);
      const rail = RAILS[i % RAILS.length]!;
      const payerName = PAYERS[setup.int(0, PAYERS.length - 1)]!;
      const remark = REMARKS[setup.int(0, REMARKS.length - 1)] ?? null;
      const date = `2026-${pad2(setup.int(1, 12))}-${pad2(setup.int(1, 28))}`;
      const reference = referenceFor(rail, date, makeRng(seed ^ 0x51ed));
      const input: NarrationInput = { rail, payerName, reference, remark, date };

      const res = narrate(input, makeRng(seed ^ 0x9e37));
      const again = narrationFor(input, makeRng(seed ^ 0x9e37));

      // Deterministic per seed; narrationFor and narrate agree.
      expect(again).toBe(res.narration);
      // Length within this format's field limit.
      expect(res.narration.length).toBeGreaterThan(0);
      expect(res.narration.length).toBeLessThanOrEqual(res.format.maxLength);
      expect(res.format.rail).toBe(rail);

      // Reference is intact, or (if a format had truncated it) at least its first 12 characters.
      const extractedRef = extractReference(res.narration);
      if (extractedRef !== null && (extractedRef === reference || (extractedRef.length >= 12 && reference.startsWith(extractedRef)))) {
        refOk += 1;
      }

      // Payer fragment present and prefix-compatible with the original payer name.
      const frag = extractPayerFragment(res.narration, res.format.id);
      if (frag !== null && frag === res.payerFragment && frag.length > 0) {
        payerExtracted += 1;
      }
      if (frag !== null && prefixCompatible(normalisePayer(frag), normalisePayer(payerName))) {
        payerOk += 1;
      }

      railsSeen.add(rail);
      banksSeen.add(res.format.bank);
      formatsSeen.add(res.format.id);
    }

    expect(refOk / N).toBeGreaterThanOrEqual(0.95);
    expect(payerExtracted).toBe(N);
    expect(payerOk / N).toBeGreaterThanOrEqual(0.9);
    expect(railsSeen.size).toBe(RAILS.length);
    expect(banksSeen.size).toBeGreaterThanOrEqual(6);
    expect(formatsSeen.size).toBeGreaterThanOrEqual(6);
  });

  test("variety: the same receipt rendered across seeds gets several banks' formats", () => {
    const date = "2026-06-18";
    const formats = new Set<string>();
    const banks = new Set<string>();
    const lines = new Set<string>();
    for (let s = 0; s < 80; s++) {
      const rail: NarrationRail = "neft";
      const reference = referenceFor(rail, date, makeRng(9000 + s));
      const res = narrate(
        { rail, payerName: "Acme Industries Private Limited", reference, remark: "INV 1043", date },
        makeRng(9100 + s),
      );
      formats.add(res.format.id);
      banks.add(res.format.bank);
      lines.add(res.narration);
      expect(res.narration.length).toBeLessThanOrEqual(res.format.maxLength);
      expect(extractReference(res.narration)).toBe(reference);
    }
    expect(formats.size).toBeGreaterThanOrEqual(6);
    expect(banks.size).toBeGreaterThanOrEqual(6);
    expect(lines.size).toBeGreaterThanOrEqual(40);
  });
});

describe("FORMATS", () => {
  test("at least six banks, every rail with at least six formats, unique ids, plausible limits", () => {
    const ids = new Set(FORMATS.map((f) => f.id));
    expect(ids.size).toBe(FORMATS.length);
    const banks = new Set(FORMATS.map((f) => f.bank));
    expect(banks.size).toBeGreaterThanOrEqual(6);
    for (const rail of RAILS) {
      expect(FORMATS.filter((f) => f.rail === rail).length).toBeGreaterThanOrEqual(6);
    }
    for (const f of FORMATS) {
      expect(f.maxLength).toBeGreaterThanOrEqual(35);
      expect(f.maxLength).toBeLessThanOrEqual(110);
      expect(f.bankName.length).toBeGreaterThan(0);
    }
  });

  test("every declared bank format is reachable and obeys its own contract with long payer and remark", () => {
    for (const rail of RAILS) {
      const want = FORMATS.filter((f) => f.rail === rail);
      const seen = new Map<string, BankFormat>();
      for (let s = 0; s < 4000 && seen.size < want.length; s++) {
        // Cycle through the three headline payer names, including both "Private Limited" and "R&D".
        const payerName = PAYERS[s % 3]!;
        const setup = makeRng(10_000 + s);
        const date = `2026-${pad2(setup.int(1, 12))}-${pad2(setup.int(1, 28))}`;
        const reference = referenceFor(rail, date, makeRng(20_000 + s));
        const input: NarrationInput = { rail, payerName, reference, remark: "INV 1043 1051 1060", date };
        const res = narrate(input, makeRng(30_000 + s));

        expect(res.format.rail).toBe(rail);
        expect(res.narration.length).toBeLessThanOrEqual(res.format.maxLength);
        if (seen.has(res.format.id)) {
          continue;
        }
        seen.set(res.format.id, res.format);

        // First sighting of this format: judge it with the long payer + long remark above.
        expect(res.narration.length).toBeLessThanOrEqual(res.format.maxLength);
        expect(extractReference(res.narration)).toBe(reference); // references survive these formats intact
        const frag = extractPayerFragment(res.narration, res.format.id);
        expect(frag).toBe(res.payerFragment);
        expect(frag).not.toBeNull();
        expect(frag!.length).toBeGreaterThanOrEqual(4);
        // Names without "&" never lose a word, so they must always stay prefix-compatible.
        if (!payerName.includes("&")) {
          expect(prefixCompatible(normalisePayer(frag!), normalisePayer(payerName))).toBe(true);
        }
      }
      expect(seen.size).toBe(want.length);
    }
  });
});

describe("referenceFor", () => {
  test("NEFT UTR: 4-letter bank code + N + 5 + YYYYMMDD + 8 digits, deterministic", () => {
    for (let i = 0; i < 50; i++) {
      const ref = referenceFor("neft", "2026-06-15", makeRng(100 + i));
      expect(ref).toBe(referenceFor("neft", "2026-06-15", makeRng(100 + i)));
      expect(ref).toMatch(/^[A-Z]{4}N5\d{16}$/);
      expect(ref.length).toBe(22);
      expect(ref.slice(6, 14)).toBe("20260615");
    }
  });

  test("RTGS UTR carries R in the fifth position", () => {
    for (let i = 955; i < 985; i++) {
      const ref = referenceFor("rtgs", "2026-06-15", makeRng(200 + i));
      expect(ref).toMatch(/^[A-Z]{4}R5\d{16}$/);
      expect(ref.length).toBe(22);
      expect(ref.slice(6, 14)).toBe("20260615");
      expect(referenceFor("rtgs", "2026-06-15", makeRng(200 + i))).toBe(ref);
    }
  });

  test("IMPS/UPI RRN: last digit of year + 3-digit day-of-year + 8 digits", () => {
    for (const rail of ["imps", "upi"] as const) {
      for (let i = 0; i < 50; i++) {
        const ref = referenceFor(rail, "2026-06-18", makeRng(300 + i));
        expect(ref).toMatch(/^\d{12}$/);
        expect(ref.slice(0, 4)).toBe("6169"); // 2026 → 6; 18 Jun 2026 is day 169 of the year
        expect(referenceFor(rail, "2026-06-18", makeRng(300 + i))).toBe(ref);
      }
    }
    expect(referenceFor("upi", "2026-01-01", makeRng(1)).slice(0, 4)).toBe("6001");
    expect(referenceFor("imps", "2025-12-31", makeRng(1)).slice(0, 4)).toBe("5365");
  });

  test("cheque: 6 digits, deterministic", () => {
    for (let i = 0; i < 500; i++) {
      const ref = referenceFor("cheque", "2026-06-18", makeRng(400 + i));
      expect(ref).toMatch(/^\d{6}$/);
      expect(referenceFor("cheque", "2026-06-18", makeRng(400 + i))).toBe(ref);
    }
  });
});

describe("normalisePayer", () => {
  test("uppercases, strips punctuation, collapses spaces and drops suffixes", () => {
    expect(normalisePayer("Acme Industries Private Limited")).toBe("ACME INDUSTRIES");
    expect(normalisePayer("Acme Industries Pvt. Ltd.")).toBe("ACME INDUSTRIES");
    expect(normalisePayer("Acme Industries P Ltd")).toBe("ACME INDUSTRIES");
    expect(normalisePayer("Acme   Industries    Limited")).toBe("ACME INDUSTRIES");
    expect(normalisePayer("Acme Industries Pvt Ltd")).toBe("ACME INDUSTRIES");
    expect(normalisePayer("R&D Systems (India) Pvt. Ltd.")).toBe("R AND D SYSTEMS");
    expect(normalisePayer("Bharat Textiles & Exports Ltd.")).toBe("BHARAT TEXTILES AND EXPORTS");
    expect(normalisePayer("Shree Ganesh Traders")).toBe("SHREE GANESH TRADERS");
    expect(normalisePayer("Sunrise Electricals LLP")).toBe("SUNRISE ELECTRICALS");
    expect(normalisePayer("Deccan Infra Projects Ltd")).toBe("DECCAN INFRA PROJECTS");
  });
});

describe("extractReference", () => {
  test("recovers UTR, RRN and cheque numbers from real-world style narrations", () => {
    const cases: [string, string][] = [
      ["NEFT CR-ICIC0000104-ACME INDUSTRIES PVT LTD-KESAR ANALYTICS PVT-ICICN52026061512345678", "ICICN52026061512345678"],
      ["NEFT-ICICN52026061512345678-ACME INDUSTRI-/INV 1043 10", "ICICN52026061512345678"],
      ["BY TRANSFER-NEFT*ICIC0000104*ICICN52026061512345678*ACME IND", "ICICN52026061512345678"],
      ["NEFT/ICICN52026061512345678/ACME INDUSTRIES/ICIC", "ICICN52026061512345678"],
      ["IMPS/P2A/612345678901/ACMEINDUS/INV 1043", "612345678901"],
      ["UPI/612345678901/ACME INDUS/acme@icici/Payment fo", "612345678901"],
      ["IMPS-ICIC0000104-ACME INDUSTRIES PVT LTD-INV 1043-612345678901", "612345678901"],
      ["RTGS CR-UTIB0000123-ACME INDUSTRIES PVT LTD-INV 1043-UTIBR52026061512345678", "UTIBR52026061512345678"],
      ["CLG/ACME INDUSTRIES PVT/000123/HDFC", "000123"],
      ["CHQ DEP 000123 ACME INDUSTRIES", "000123"],
      // A UTR cut by a field limit still yields its visible prefix (≥ 12 chars).
      ["NEFT CR-ICIC0000104-ACME INDUSTRIES PVT-ICICN5202606", "ICICN5202606"],
    ];
    for (const [narration, expected] of cases) {
      expect(extractReference(narration)).toBe(expected);
    }
  });

  test("returns null when no reference is present", () => {
    expect(extractReference("SALARY CREDIT")).toBeNull();
    expect(extractReference("BY TRANSFER-ACME INDUSTRIES")).toBeNull();
    expect(extractReference("")).toBeNull();
  });
});
