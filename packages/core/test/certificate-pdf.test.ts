import { describe, expect, test } from "bun:test";
import type { Paise } from "../src/money.ts";
import type { TdsCertificate } from "../src/world/types.ts";
import {
  parseCertificatePdf,
  parseCertificateText,
  pdfText,
  type ParsedCertificate,
} from "../src/recon/certificate-pdf.ts";
import { generateWorld } from "../../synth/src/generate.ts";
import { renderCertificatePdf } from "../../synth/src/render/certificate.ts";
import { makeRng } from "../../synth/src/rng.ts";

const sumPaise = (xs: Paise[]): Paise => xs.reduce((a, b) => a + b, 0);

type CertificateFields = Omit<ParsedCertificate, "warnings">;

const certificateFields = (cert: TdsCertificate): CertificateFields => {
  const { id, pdf, ...rest } = cert;
  void id;
  void pdf;
  return rest;
};

const withoutWarnings = (parsed: ParsedCertificate): CertificateFields => {
  const { warnings, ...rest } = parsed;
  void warnings;
  return rest;
};

/* ------------------------------ fixtures ------------------------------- */

const certWith40Lines = (): TdsCertificate => {
  const lines: TdsCertificate["lines"] = Array.from({ length: 40 }, (_, i) => {
    const month = 4 + Math.floor(i / 10); // Apr, May, Jun, Jul
    const day = (i % 10) * 2 + 3;
    const date = `2026-0${month}-${String(day).padStart(2, "0")}`;
    const noChallan = i % 7 === 3;
    return {
      date,
      amountPaid: 2_50_000_00 + i * 37_531_29,
      tds: 25_000_00 + i * 3_753_13,
      sectionOrCode: "1027",
      challanSerial: noChallan ? null : String(1000 + i),
      bsrCode: noChallan ? null : "6390001",
    };
  });
  return {
    id: "CERT-131-0040",
    form: "131",
    certificateNo: "131-CERT-202627-0040",
    deductor: {
      name: "Meridian Analytics Private Limited",
      tan: "MUMT12345H",
      pan: "AABCM1234F",
      address: "14th Floor, Lodha Excelus, Apollo Mills Compound, N. M. Joshi Marg, Mahalaxmi, Mumbai 400011",
    },
    deducteeName: "Aarna Cloudworks LLP",
    deducteePan: "AAJFA4321Q",
    quarter: "Q1 TY2026-27",
    periodFrom: "2026-04-01",
    periodTo: "2026-07-31",
    issuedOn: "2026-08-10",
    lines,
    totalTds: sumPaise(lines.map((l) => l.tds)),
    pdf: null,
  };
};

/* --------------------------- generated worlds --------------------------- */

describe("parseCertificatePdf — generated worlds", () => {
  for (const seed of [1, 101, 102] as const) {
    test(
      `seed ${seed}: 100% of certificates parse back exactly with no warnings`,
      async () => {
        const { world } = generateWorld(seed);
        expect(world.certificates.length).toBeGreaterThan(0);

        let parsedCount = 0;
        let exact = 0;
        let textExtractMs = 0;
        let parseMs = 0;
        let maxMs = 0;
        let slowestId = "";

        for (const cert of world.certificates) {
          const bytes = await renderCertificatePdf(cert, makeRng(1));
          const t0 = performance.now();
          const parsed = await parseCertificatePdf(bytes);
          const ms = performance.now() - t0;
          parsedCount += 1;
          parseMs += ms;
          if (ms > maxMs) {
            maxMs = ms;
            slowestId = cert.id;
          }

          // warnings must be empty; any mismatch fails with the certificate id for context.
          expect({ cert: cert.id, warnings: parsed.warnings }).toEqual({ cert: cert.id, warnings: [] });
          expect(withoutWarnings(parsed)).toEqual(certificateFields(cert));
          if (Bun.deepEquals(withoutWarnings(parsed), certificateFields(cert))) exact += 1;

          // pdfText is the raw text entry point and must contain the certificate number too.
          const t1 = performance.now();
          const text = await pdfText(bytes);
          textExtractMs += performance.now() - t1;
          expect(text).toContain(cert.certificateNo);
        }

        console.log(
          `[certificate-pdf] seed ${seed}: ${exact}/${parsedCount} exact — parseCertificatePdf avg ` +
            `${(parseMs / parsedCount).toFixed(2)}ms, max ${maxMs.toFixed(1)}ms (${slowestId}), ` +
            `pdfText avg ${(textExtractMs / parsedCount).toFixed(2)}ms`,
        );
        expect(exact).toBe(world.certificates.length);
        expect(parsedCount).toBe(world.certificates.length);
      },
      120_000,
    );
  }
});

/* --------------------------- multi-page, 40 lines ------------------------ */

describe("parseCertificatePdf — multi-page pagination", () => {
  test(
    "a hand-made 40-line Form 131 spanning 3 pages round-trips including null challans",
    async () => {
      const cert = certWith40Lines();
      const bytes = await renderCertificatePdf(cert, makeRng(1));

      // Confirm the PDF really is multi-page with repeated running headers/footers.
      const text = await pdfText(bytes);
      const pageMarkers = text.match(/Page \d+ of \d+/g) ?? [];
      expect(pageMarkers.length).toBeGreaterThan(1);
      expect(text).toContain("Continuation Sheet");
      expect(text).toContain("(continued)");

      const parsed = await parseCertificatePdf(bytes);
      expect(parsed.warnings).toEqual([]);
      expect(withoutWarnings(parsed)).toEqual(certificateFields(cert));
      expect(parsed.lines).toHaveLength(40);
      expect(parsed.lines.filter((l) => l.challanSerial === null).length).toBeGreaterThan(0);
      expect(parsed.lines.filter((l) => l.bsrCode === null).length).toBeGreaterThan(0);
      expect(parsed.lines.every((l) => (l.challanSerial === null) === (l.bsrCode === null))).toBe(true);
      expect(parsed.totalTds).toBe(sumPaise(parsed.lines.map((l) => l.tds)));
    },
    60_000,
  );
});

/* ------------------------------ corruption ------------------------------- */

/** Corrupt the TDS figure printed on the first row of the "Summary of payment" table. */
const corruptFirstPaymentTds = (text: string): { corrupted: string; newPaise: Paise } => {
  const lines = text.split("\n");
  let inPayment = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (/^Summary of payment/i.test(line)) {
      inPayment = true;
      continue;
    }
    if (!inPayment) continue;
    if (/^Summary of tax deducted and deposited/i.test(line)) break;
    const m = /^(\d+)\s+([\d,]+\.\d{2})\s+(\S+)\s+(\d{4}-\d{2}-\d{2})\s+([\d,]+\.\d{2})$/.exec(line);
    if (!m) continue;
    const oldRaw = m[5] ?? "";
    const digits = oldRaw.replace(/,/g, "").split(".");
    const oldPaise = Number.parseInt(digits[0] ?? "0", 10) * 100 + Number.parseInt(digits[1] ?? "00", 10);
    const newPaise = oldPaise + 123_45; // +₹123.45, never equal to the printed figure
    const newRaw = `${Math.floor(newPaise / 100).toLocaleString("en-IN")}.${String(newPaise % 100).padStart(2, "0")}`;
    const replaced = `${m[1]} ${m[2]} ${m[3]} ${m[4]} ${newRaw}`;
    lines[i] = replaced;
    return { corrupted: lines.join("\n"), newPaise };
  }
  throw new Error("test setup: no payment row found to corrupt");
};

describe("parseCertificateText — validation and corruption", () => {
  test("a corrupted payment-row TDS parses without throwing and warns about totals", async () => {
    const { world } = generateWorld(1);
    const cert = world.certificates[0];
    if (!cert) throw new Error("test setup: seed 1 has no certificates");
    const original = await pdfText(await renderCertificatePdf(cert, makeRng(1)));

    const { corrupted, newPaise } = corruptFirstPaymentTds(original);
    const parsed = parseCertificateText(corrupted);
    expect(parsed.warnings.length).toBeGreaterThan(0);
    expect(parsed.warnings.join(" | ")).toMatch(/TDS total mismatch/i);
    expect(parsed.warnings.join(" | ")).toMatch(/total/i);
    // The altered figure is what was actually parsed from the text; the printed total is unchanged.
    expect(parsed.lines[0]?.tds).toBe(newPaise);
    expect(parsed.totalTds).toBe(cert.totalTds);
    expect(parsed.lines[0]?.tds).not.toBe(cert.lines[0]?.tds);
  });

  test("corrupting a tax-deposit table amount also warns about totals", async () => {
    const { world } = generateWorld(1);
    const cert = world.certificates[0];
    if (!cert) throw new Error("test setup: seed 1 has no certificates");
    const original = await pdfText(await renderCertificatePdf(cert, makeRng(1)));
    const lines = original.split("\n");
    let inDeposit = false;
    let changed = false;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? "";
      if (/^Summary of tax deducted and deposited/i.test(line)) {
        inDeposit = true;
        continue;
      }
      if (!inDeposit) continue;
      const m = /^(\d+)\s+(\S+)\s+(\S+)\s+([\d,]+\.\d{2})\s+(\d{4}-\d{2}-\d{2})$/.exec(line);
      if (!m) continue;
      const digits = (m[4] ?? "").replace(/,/g, "").split(".");
      const oldPaise = Number.parseInt(digits[0] ?? "0", 10) * 100 + Number.parseInt(digits[1] ?? "00", 10);
      const newPaise = oldPaise + 100_00;
      const newRaw = `${Math.floor(newPaise / 100).toLocaleString("en-IN")}.${String(newPaise % 100).padStart(2, "0")}`;
      lines[i] = `${m[1]} ${m[2]} ${m[3]} ${newRaw} ${m[5]}`;
      changed = true;
      break;
    }
    expect(changed).toBe(true);
    const parsed = parseCertificateText(lines.join("\n"));
    expect(parsed.warnings.join(" | ")).toMatch(/TDS total mismatch/i);
    expect(parsed.warnings.join(" | ")).toMatch(/total/i);
  });

  test("invalid TAN / PAN shapes push warnings instead of throwing", async () => {
    const { world } = generateWorld(1);
    const cert = world.certificates[0];
    if (!cert) throw new Error("test setup: seed 1 has no certificates");
    const original = await pdfText(await renderCertificatePdf(cert, makeRng(1)));
    const lines = original.split("\n");
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i] === cert.deductor.tan) lines[i] = "BADTAN";
      if (lines[i] === cert.deductor.pan) lines[i] = "BADPAN";
      if (lines[i] === cert.deducteePan) lines[i] = "BADPAN2";
    }
    const parsed = parseCertificateText(lines.join("\n"));
    expect(parsed.deductor.tan).toBe("BADTAN");
    expect(parsed.warnings.some((w) => /Invalid deductor TAN/i.test(w))).toBe(true);
    expect(parsed.warnings.some((w) => /Invalid deductor PAN/i.test(w))).toBe(true);
    expect(parsed.warnings.some((w) => /Invalid deductee PAN/i.test(w))).toBe(true);
    expect(parsed.warnings.some((w) => /total/i.test(w))).toBe(false);
  });

  test("non-certificate text throws", () => {
    expect(() => parseCertificateText("Dear Sir, please find attached our invoice for March.")).toThrow(
      /not a TDS certificate/i,
    );
    expect(() => parseCertificateText("")).toThrow();
    expect(() => parseCertificateText("   \n\n  ")).toThrow();
    // A form heading with no certificate structure at all is still not a certificate.
    expect(() => parseCertificateText("FORM No. 131\nSome unrelated notes.")).toThrow(/not a TDS certificate/i);
  });
});

/* --------------------- handcrafted text: Rs. and dashes ------------------ */

describe("parseCertificateText — handcrafted text tolerances", () => {
  test("parses a 16A text with Rs. prefixes, em-dash nulls and inline page chrome", () => {
    const text = [
      "FORM NO. 16A",
      "Certificate under section 203 of the Income-tax Act, 1961 for tax deducted at source",
      "Certificate No. HNDMADE1 Last updated on 2026-05-15",
      "Name and address of the Deductor",
      "Acme Corp Private Limited",
      "12, MG Road, Bengaluru",
      "PAN of the Deductor",
      "AABCA1234F",
      "TAN of the Deductor",
      "BLRA12345M",
      "Name of the Deductee",
      "Kesar Analytics Pvt Ltd",
      "PAN of the Deductee",
      "AAHCK4821M",
      "Quarter",
      "Q4 FY2025-26",
      "Period from",
      "2026-01-01",
      "Period to",
      "2026-03-31",
      "Summary of payment",
      "Sl. Amount paid/credited (Rs.) Section Date of payment/credit TDS (Rs.)",
      "1 Rs. 1,00,000.50 194J 2026-01-15 Rs. 5,000.25",
      "2 Rs. 1234 194C 2026-02-20 Rs. 12.50",
      "Total Rs. 1,01,234.50 Rs. 5,012.75",
      "Summary of tax deducted and deposited",
      "Sl. BSR code Challan serial Amount (Rs.) Date",
      "1 — 00042 Rs. 5,000.25 2026-01-15",
      "2 0510001 - Rs. 12.50 2026-02-20",
      "Total Rs. 5,012.75",
      "Total TDS Rs. 5,012.75",
      "Verification",
      "Date: 2026-05-15 For and on behalf of",
      "Authorised Signatory",
      "Form 16A | Certificate No. HNDMADE1 | TAN BLRA12345M Page 1 of 1",
    ].join("\n");

    const parsed = parseCertificateText(text);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.form).toBe("16A");
    expect(parsed.certificateNo).toBe("HNDMADE1");
    expect(parsed.deductor).toEqual({
      name: "Acme Corp Private Limited",
      tan: "BLRA12345M",
      pan: "AABCA1234F",
      address: "12, MG Road, Bengaluru",
    });
    expect(parsed.deducteeName).toBe("Kesar Analytics Pvt Ltd");
    expect(parsed.deducteePan).toBe("AAHCK4821M");
    expect(parsed.quarter).toBe("Q4 FY2025-26");
    expect(parsed.periodFrom).toBe("2026-01-01");
    expect(parsed.periodTo).toBe("2026-03-31");
    expect(parsed.issuedOn).toBe("2026-05-15");
    expect(parsed.lines).toEqual([
      {
        date: "2026-01-15",
        amountPaid: 1_00_000_50,
        tds: 5_000_25,
        sectionOrCode: "194J",
        challanSerial: "00042",
        bsrCode: null,
      },
      {
        date: "2026-02-20",
        amountPaid: 1234_00,
        tds: 12_50,
        sectionOrCode: "194C",
        challanSerial: null,
        bsrCode: "0510001",
      },
    ]);
    expect(parsed.totalTds).toBe(5_012_75);
  });
});
