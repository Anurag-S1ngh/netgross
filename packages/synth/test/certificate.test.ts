import { describe, expect, test } from "bun:test";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { PDFDocument } from "pdf-lib";
import { extractText, getDocumentProxy } from "unpdf";
import type { Paise } from "@netgross/core/money.ts";
import type { TdsCertificate } from "@netgross/core/world/types.ts";
import { formatIndianPaise, renderCertificatePdf, rupeesInWords } from "../src/render/certificate.ts";
import { makeRng } from "../src/rng.ts";

const SAMPLE_PATH =
  "/private/tmp/claude-501/-Users-adityasingh-Downloads-FullStack-Web-Development-Projects-hackathon/b15e25a9-eb96-4af2-a722-df43d67d178e/scratchpad/sample-form131.pdf";

const extractPages = async (bytes: Uint8Array): Promise<string[]> => {
  // pdf.js may take ownership of the buffer it is handed, so give it a copy.
  const pdf = await getDocumentProxy(bytes.slice());
  const { text } = await extractText(pdf, { mergePages: false });
  return text;
};

/** Collapse all whitespace (including extraction line breaks) so wrapped phrases can be matched. */
const flatten = (pages: string[]): string => pages.join(" ").replace(/\s+/g, " ");

const sumPaise = (xs: Paise[]): Paise => xs.reduce((a, b) => a + b, 0);

const cert131Fixture = (): TdsCertificate => {
  const lines: TdsCertificate["lines"] = [
    {
      date: "2026-04-18",
      amountPaid: 12_50_000_00,
      tds: 1_25_000_00,
      sectionOrCode: "1027",
      challanSerial: "00412",
      bsrCode: "6390001",
    },
    {
      date: "2026-05-22",
      amountPaid: 4_75_500_50,
      tds: 9_510_00,
      sectionOrCode: "1027",
      challanSerial: null,
      bsrCode: null,
    },
    {
      date: "2026-06-09",
      amountPaid: 1_23_456_50,
      tds: 2_469_13,
      sectionOrCode: "1027",
      challanSerial: "00577",
      bsrCode: "6390001",
    },
  ];
  return {
    id: "CERT-131-0007",
    form: "131",
    certificateNo: "131-CERT-202627-0007",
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
    periodTo: "2026-06-30",
    issuedOn: "2026-07-15",
    lines,
    totalTds: sumPaise(lines.map((l) => l.tds)),
    pdf: null,
  };
};

const cert16AFixture = (): TdsCertificate => {
  const lines: TdsCertificate["lines"] = [
    {
      date: "2026-01-20",
      amountPaid: 8_40_000_00,
      tds: 84_000_00,
      sectionOrCode: "194J",
      challanSerial: "00214",
      bsrCode: "0510001",
    },
    {
      date: "2026-03-11",
      amountPaid: 2_15_750_25,
      tds: 4_315_01,
      sectionOrCode: "194C",
      challanSerial: null,
      bsrCode: null,
    },
  ];
  return {
    id: "CERT-16A-0042",
    form: "16A",
    certificateNo: "16A-CERT-2526-0142",
    deductor: {
      name: "Kestrel Systems India Private Limited",
      tan: "DELK98765M",
      pan: "AAECK5678P",
      address: "Unit 402, Tower B, Cyber Greens, DLF Phase III, Gurugram, Haryana 122002",
    },
    deducteeName: "Aarna Cloudworks LLP",
    deducteePan: "AAJFA4321Q",
    quarter: "Q4 FY2025-26",
    periodFrom: "2026-01-01",
    periodTo: "2026-03-31",
    issuedOn: "2026-05-15",
    lines,
    totalTds: sumPaise(lines.map((l) => l.tds)),
    pdf: null,
  };
};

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

describe("rupeesInWords", () => {
  test("specified cases", () => {
    expect(rupeesInWords(0)).toBe("Zero Rupees");
    expect(rupeesInWords(1)).toBe("Zero Rupees and One Paise");
    expect(rupeesInWords(100000)).toBe("One Thousand Rupees");
    expect(rupeesInWords(1_00_00_000)).toBe("One Lakh Rupees");
    expect(rupeesInWords(12_34_56_789_00)).toBe(
      "Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine Rupees",
    );
  });

  test("rupees and paise", () => {
    expect(rupeesInWords(1234550)).toBe("Twelve Thousand Three Hundred Forty Five Rupees and Fifty Paise");
    expect(rupeesInWords(1_36_979_13)).toBe(
      "One Lakh Thirty Six Thousand Nine Hundred Seventy Nine Rupees and Thirteen Paise",
    );
    expect(rupeesInWords(101)).toBe("One Rupee and One Paise");
  });

  test("large Indian groups and edge cases", () => {
    expect(rupeesInWords(10_00_00_00_000)).toBe("Ten Crore Rupees");
    expect(rupeesInWords(1_00_00_00_000_00)).toBe("One Arab Rupees");
    expect(rupeesInWords(100_005 * 100)).toBe("One Lakh Five Rupees");
    expect(rupeesInWords(10_00_00_05)).toBe("One Lakh Rupees and Five Paise");
    expect(rupeesInWords(-250000)).toBe("Minus Two Thousand Five Hundred Rupees");
    expect(() => rupeesInWords(1.5)).toThrow(RangeError);
  });
});

describe("formatIndianPaise", () => {
  test("Indian grouping with two decimals", () => {
    expect(formatIndianPaise(12345650)).toBe("1,23,456.50");
    expect(formatIndianPaise(0)).toBe("0.00");
    expect(formatIndianPaise(5)).toBe("0.05");
    expect(formatIndianPaise(100000)).toBe("1,000.00");
    expect(formatIndianPaise(1_00_00_000)).toBe("1,00,000.00");
    expect(formatIndianPaise(12_34_56_789_00)).toBe("12,34,56,789.00");
    expect(formatIndianPaise(-12345650)).toBe("-1,23,456.50");
  });
});

describe("renderCertificatePdf — Form 131", () => {
  test("renders a single-page certificate whose text round-trips through extraction", async () => {
    const cert = cert131Fixture();
    const bytes = await renderCertificatePdf(cert, makeRng(131));
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.byteLength).toBeGreaterThan(1000);

    const pages = await extractPages(bytes);
    expect(pages.length).toBe(1);
    const flat = flatten(pages);

    // Title and statutory line
    expect(flat).toContain("FORM No. 131");
    expect(flat).toContain(
      "[See rule —] Certificate under section 395 of the Income-tax Act, 2025 for tax deducted at source",
    );

    // Certificate identity and deductor / deductee particulars
    expect(flat).toContain("Certificate No. 131-CERT-202627-0007");
    expect(flat).toContain("Last updated on 2026-07-15");
    expect(flat).toContain("Name and address of the Deductor");
    expect(flat).toContain(cert.deductor.name);
    expect(flat).toContain("Mahalaxmi, Mumbai 400011");
    expect(flat).toContain("PAN of the Deductor AABCM1234F");
    expect(flat).toContain("TAN of the Deductor MUMT12345H");
    expect(flat).toContain("Name of the Deductee Aarna Cloudworks LLP");
    expect(flat).toContain("PAN of the Deductee AAJFA4321Q");
    expect(flat).toContain("Quarter Q1 TY2026-27");
    expect(flat).toContain("Period from 2026-04-01");
    expect(flat).toContain("Period to 2026-06-30");

    // Form 131 uses payment codes, not section numbers
    expect(flat).toContain("Summary of payment");
    expect(flat).toContain("Summary of tax deducted and deposited");
    expect(flat).toContain("Payment code");
    expect(flat).not.toContain("Section");

    // Every line: amount paid, TDS, code, date, challan details
    for (const line of cert.lines) {
      expect(flat).toContain(formatIndianPaise(line.amountPaid));
      expect(flat).toContain(formatIndianPaise(line.tds));
      expect(flat).toContain(line.sectionOrCode);
      expect(flat).toContain(line.date);
      if (line.bsrCode !== null) expect(flat).toContain(line.bsrCode);
      if (line.challanSerial !== null) expect(flat).toContain(line.challanSerial);
    }
    // Null BSR code / challan serial print as an em dash
    expect(pages[0]).toContain("—");
    expect(flat).toContain("BSR code Challan serial Amount (Rs.) Date");

    // Totals and verification
    const totalFmt = formatIndianPaise(cert.totalTds); // "1,36,979.13"
    expect(totalFmt).toBe("1,36,979.13");
    expect(totalFmt).toBe(formatIndianPaise(1_36_979_13));
    expect(flat).toContain(`Total TDS Rs. ${totalFmt}`);
    expect(flat).toContain(
      `I, Meridian Analytics Private Limited, certify that a sum of Rs. ${totalFmt} ` +
        `(One Lakh Thirty Six Thousand Nine Hundred Seventy Nine Rupees and Thirteen Paise) ` +
        `has been deducted and deposited to the credit of the Central Government`,
    );
    expect(flat).toContain("Verification");
    expect(flat).toContain("Authorised Signatory");
    expect(flat).toContain(`Date: 2026-07-15`);
    expect(flat).toContain("Page 1 of 1");

    // Metadata
    const reloaded = await PDFDocument.load(bytes);
    expect(reloaded.getTitle()).toBe(`Form 131 ${cert.certificateNo}`);
    expect(reloaded.getAuthor()).toBe(cert.deductor.name);
    expect(reloaded.getSubject()).toContain("Form 131");

    // Content streams are uncompressed and objects are not packed into object streams
    const rawPdf = new TextDecoder("latin1").decode(bytes);
    expect(rawPdf.startsWith("%PDF-")).toBe(true);
    expect(rawPdf).not.toContain("/FlateDecode");
    expect(rawPdf).not.toContain("/ObjStm");
    expect(rawPdf).not.toContain("/XRefStm");

    // Sample artifact for manual inspection
    await mkdir(dirname(SAMPLE_PATH), { recursive: true });
    await writeFile(SAMPLE_PATH, bytes);
    const written = await stat(SAMPLE_PATH);
    expect(written.size).toBe(bytes.byteLength);
  });
});

describe("renderCertificatePdf — Form 16A", () => {
  test("renders under the 1961 Act with a Section column", async () => {
    const cert = cert16AFixture();
    const bytes = await renderCertificatePdf(cert, makeRng(16));
    const pages = await extractPages(bytes);
    expect(pages.length).toBe(1);
    const flat = flatten(pages);

    expect(flat).toContain("FORM NO. 16A");
    expect(flat).toContain(
      "Certificate under section 203 of the Income-tax Act, 1961 for tax deducted at source",
    );
    expect(flat).not.toContain("Income-tax Act, 2025");
    expect(flat).not.toContain("FORM No. 131");

    expect(flat).toContain(`Certificate No. ${cert.certificateNo}`);
    expect(flat).toContain("Last updated on 2026-05-15");
    expect(flat).toContain(cert.deductor.name);
    expect(flat).toContain(cert.deductor.tan);
    expect(flat).toContain(cert.deductor.pan);
    expect(flat).toContain(cert.deducteeName);
    expect(flat).toContain(cert.deducteePan);
    expect(flat).toContain("Quarter Q4 FY2025-26");
    expect(flat).toContain("Period from 2026-01-01");
    expect(flat).toContain("Period to 2026-03-31");

    // Form 16A labels the code column "Section"
    expect(flat).toContain("Section");
    expect(flat).not.toContain("Payment code");

    for (const line of cert.lines) {
      expect(flat).toContain(formatIndianPaise(line.amountPaid));
      expect(flat).toContain(formatIndianPaise(line.tds));
      expect(flat).toContain(line.sectionOrCode);
      expect(flat).toContain(line.date);
    }
    expect(flat).toContain("194J");
    expect(flat).toContain("194C");
    expect(flat).toContain("0510001");
    expect(flat).toContain("00214");

    // 84,000.00 + 4,315.01 = 88,315.01
    expect(cert.totalTds).toBe(88_315_01);
    expect(flat).toContain("Total TDS Rs. 88,315.01");
    expect(flat).toContain(
      "certify that a sum of Rs. 88,315.01 " +
        "(Eighty Eight Thousand Three Hundred Fifteen Rupees and One Paise) has been deducted and deposited",
    );

    const reloaded = await PDFDocument.load(bytes);
    expect(reloaded.getTitle()).toBe(`Form 16A ${cert.certificateNo}`);
  });

  test("rng affects only cosmetic layout, never extracted content", async () => {
    const cert = cert16AFixture();
    const a = await renderCertificatePdf(cert, makeRng(1));
    const b = await renderCertificatePdf(cert, makeRng(987654321));
    const flatA = flatten(await extractPages(a));
    const flatB = flatten(await extractPages(b));
    expect(flatA).toBe(flatB);
  });
});

describe("renderCertificatePdf — pagination", () => {
  test("40 lines flow across multiple pages with repeated headers and every figure intact", async () => {
    const cert = certWith40Lines();
    const bytes = await renderCertificatePdf(cert, makeRng(4040));
    const pages = await extractPages(bytes);
    expect(pages.length).toBeGreaterThan(1);

    // Each page carries its own footer page number
    pages.forEach((page, i) => {
      expect(page).toContain(`Page ${i + 1} of ${pages.length}`);
    });

    // First page has the title; continuation pages have the running header
    const flat = flatten(pages);
    expect(flat).toContain("FORM No. 131");
    expect(flat).toContain(`Certificate No. ${cert.certificateNo}`);
    for (let i = 1; i < pages.length; i += 1) {
      expect(pages[i]).toContain("Continuation Sheet");
    }
    // Both tables repeat their headings on overflow pages
    expect(flat.match(/Summary of payment/g)?.length).toBeGreaterThanOrEqual(2);
    expect(flat.match(/Summary of tax deducted and deposited/g)?.length).toBeGreaterThanOrEqual(2);
    expect(flat).toContain("(continued)");

    // Identity fields and every line's formatted amount and TDS survive extraction
    expect(flat).toContain(cert.certificateNo);
    expect(flat).toContain(cert.deductor.tan);
    expect(flat).toContain(cert.deducteePan);
    for (const line of cert.lines) {
      expect(flat).toContain(formatIndianPaise(line.amountPaid));
      expect(flat).toContain(formatIndianPaise(line.tds));
    }
    const totalFmt = formatIndianPaise(cert.totalTds);
    expect(flat).toContain(`Total TDS Rs. ${totalFmt}`);
    expect(flat).toContain(`certify that a sum of Rs. ${totalFmt}`);
    expect(flat).toContain(rupeesInWords(cert.totalTds));
    // Sl. numbers 1..40 are all printed
    expect(pages.join(" ").replace(/\s+/g, " ")).toContain("40");
    expect(pages[pages.length - 1]).toContain("Authorised Signatory");

    const reloaded = await PDFDocument.load(bytes);
    expect(reloaded.getPageCount()).toBe(pages.length);
    expect(reloaded.getTitle()).toBe(`Form 131 ${cert.certificateNo}`);
  });
});
