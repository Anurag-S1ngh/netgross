/**
 * Deterministic parser for TDS certificate PDFs (Form 131 / Form 16A).
 *
 * Reads the text extracted by unpdf (pdf.js) from a TRACES-style certificate: identity fields are
 * taken from their printed labels, and the "Summary of payment" / "Summary of tax deducted and
 * deposited" tables are read row by row and joined on the printed Sl. number. Running headers,
 * footers ("Page X of Y") and "(continued)" table headings on continuation pages are ignored, so
 * multi-page certificates parse the same as single-page ones.
 *
 * Money is parsed to exact integer paise with regex/string digit arithmetic (never parseFloat on
 * an amount). Inconsistencies — malformed TAN/PAN, line totals that do not add up, a missing
 * deposit row — never throw: they are reported in `warnings`. Only text that is clearly not a
 * certificate (no Form 131 / 16A heading, or no certificate structure at all) throws.
 */
import { extractText, getDocumentProxy } from "unpdf";
import type { Paise } from "../money.ts";
import type { TdsCertificate } from "../world/types.ts";

export type ParsedCertificate = Omit<TdsCertificate, "id" | "pdf"> & { warnings: string[] };

/* ---------------------------------- PDF ---------------------------------- */

/** Extract the full text of a PDF (all pages merged in order) with unpdf / pdf.js. */
export const pdfText = async (bytes: Uint8Array): Promise<string> => {
  // pdf.js may take ownership of (and detach) the buffer it is handed, so pass it a fresh copy.
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: true });
  return text;
};

/* --------------------------------- money --------------------------------- */

/**
 * A non-negative rupee figure as printed: plain digits, Western grouping (1,234,567) or Indian
 * grouping (1,23,456 / 12,34,567 / 1,00,000). Grouped alternatives come first so a grouped run
 * is consumed whole rather than being cut short by the plain-digits branch.
 */
const NUM_SRC = String.raw`(?:\d{1,2}(?:,\d{2})*,\d{3}|\d{1,3}(?:,\d{3})+|\d+)`;
const MONEY_CAP = String.raw`((?:Rs\.?\s*)?${NUM_SRC}(?:\.\d{1,2})?)`;

const PAISE_RE = new RegExp(String.raw`^(\d{1,2}(?:,\d{2})*,\d{3}|\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$`);

/**
 * "1,23,456.50" / "Rs. 1,23,456.50" / "₹1,000" / "Rs.1234.5" → integer paise, or null if the
 * string is not a well-formed rupee amount. Integer digits only: no parseFloat, no float
 * multiplication.
 */
const parsePaise = (raw: string): Paise | null => {
  let s = raw.trim().replace(/\s+/g, "");
  if (s.length === 0) return null;
  s = s.replace(/^(?:Rs\.?|INR|₹)/i, "");
  let negative = false;
  if (s.startsWith("-")) {
    negative = true;
    s = s.slice(1);
  } else if (s.startsWith("+")) {
    s = s.slice(1);
  }
  s = s.replace(/^(?:Rs\.?|INR|₹)/i, "");
  const m = PAISE_RE.exec(s);
  if (!m) return null;
  const wholeDigits = (m[1] ?? "").replace(/,/g, "");
  const fracDigits = (m[2] ?? "").padEnd(2, "0");
  const whole = Number.parseInt(wholeDigits, 10);
  const frac = Number.parseInt(fracDigits, 10);
  if (!Number.isSafeInteger(whole) || !Number.isSafeInteger(frac)) return null;
  const paise = whole * 100 + frac;
  if (!Number.isSafeInteger(paise)) return null;
  return negative ? -paise : paise;
};

/** Whitespace-separated amounts ("Total 10,54,212.00 80,650.00" or with "Rs." tokens). */
const parseMoneyList = (text: string): Paise[] => {
  const tokens = text.trim().split(/\s+/).filter((t) => t.length > 0);
  const values: Paise[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i] ?? "";
    const bare = tok.replace(/^(?:Rs\.?|INR|₹)/i, "");
    if (bare.length === 0) {
      // A standalone "Rs." / "INR" / "₹" token: the amount is the next token.
      const next = tokens[i + 1];
      if (next !== undefined) {
        const value = parsePaise(next);
        if (value !== null) {
          values.push(value);
          i += 1;
        }
      }
      continue;
    }
    const value = parsePaise(tok);
    if (value !== null) values.push(value);
  }
  return values;
};

/** Integer paise to Indian-grouped rupees for warning text only ("1,23,456.50"). */
const formatPaise = (paise: Paise): string => {
  const negative = paise < 0;
  const abs = Math.abs(paise);
  const digits = String(Math.floor(abs / 100));
  const fraction = String(abs % 100).padStart(2, "0");
  let grouped: string;
  if (digits.length <= 3) {
    grouped = digits;
  } else {
    const last3 = digits.slice(-3);
    let head = digits.slice(0, -3);
    const chunks: string[] = [];
    while (head.length > 2) {
      chunks.unshift(head.slice(-2));
      head = head.slice(0, -2);
    }
    if (head.length > 0) chunks.unshift(head);
    grouped = `${chunks.join(",")},${last3}`;
  }
  return `${negative ? "-" : ""}${grouped}.${fraction}`;
};

/* -------------------------------- helpers -------------------------------- */

const TAN_RE = /^[A-Z]{4}\d{5}[A-Z]$/;
const PAN_RE = /^[A-Z]{5}\d{4}[A-Z]$/;

const DATE_SRC = String.raw`\d{4}-\d{2}-\d{2}`;
const DATE_RE = new RegExp(DATE_SRC);

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Case-insensitive anchored label regex with the remainder of the line in group 1. */
const labelRegex = (label: string): RegExp =>
  new RegExp(`^${escapeRegExp(label)}(?=$|[\\s:])\\s*:?\\s*(.*)$`, "i");

const normalizeLines = (text: string): string[] =>
  text
    .replace(/\r\n?/g, "\n")
    .replace(/\f/g, "\n")
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0);

const FORM_TITLE_RE = /^FORM\s*(?:No\.?\s*)?(131|16A)\b/i;

/** Repeated per-page chrome: continuation running headers and "Page X of Y" footers. */
const isRunningHeaderOrFooter = (line: string): boolean => {
  if (/^FORM\s*(?:No\.?\s*)?(?:131|16A)\b/i.test(line) && /Continuation Sheet\s*$/i.test(line)) return true;
  if (/^Continuation Sheet$/i.test(line)) return true;
  if (/\bPage\s+\d+\s+of\s+\d+\b/i.test(line)) return true;
  if (/^Form\s+(?:131|16A)\s*\|\s*Certificate No\./i.test(line)) return true;
  return false;
};

type LabelHit = { index: number; rest: string };

const findLabel = (lines: string[], re: RegExp): LabelHit | null => {
  for (let i = 0; i < lines.length; i += 1) {
    const m = re.exec(lines[i] ?? "");
    if (m) return { index: i, rest: (m[1] ?? "").trim() };
  }
  return null;
};

const firstToken = (value: string): string => value.trim().split(/\s+/)[0] ?? "";

/** "—" (and its common ASCII variants) in a deposit table cell means absent → null. */
const nullishToken = (token: string): string | null => {
  const t = token.trim();
  if (t.length === 0) return null;
  if (/^(?:—|–|-|−|N\/A|NA|Nil)$/i.test(t)) return null;
  return t;
};

/* ------------------------------ table shapes ------------------------------ */

const PAY_ROW_RE = new RegExp(
  String.raw`^(\d+)\s+${MONEY_CAP}\s+(\S+)\s+(${DATE_SRC})\s+${MONEY_CAP}$`,
  "i",
);
const DEP_ROW_RE = new RegExp(
  String.raw`^(\d+)\s+(\S+)\s+(\S+)\s+${MONEY_CAP}\s+(${DATE_SRC})$`,
  "i",
);

type PaymentRow = { sl: number; amountPaid: Paise; sectionOrCode: string; date: string; tds: Paise };
type DepositRow = { sl: number; bsrCode: string | null; challanSerial: string | null; amount: Paise; date: string };

/* -------------------------------- parser --------------------------------- */

export const parseCertificateText = (text: string): ParsedCertificate => {
  if (typeof text !== "string" || text.trim().length === 0) {
    throw new Error("Not a TDS certificate: empty text");
  }

  const rawLines = normalizeLines(text);

  // The form heading is the hard requirement: without it this is not a certificate at all.
  let form: "131" | "16A" | null = null;
  for (const line of rawLines) {
    const m = FORM_TITLE_RE.exec(line);
    if (m) {
      form = (m[1] ?? "").toUpperCase() === "16A" ? "16A" : "131";
      break;
    }
  }
  if (form === null) {
    throw new Error("Not a TDS certificate: no Form 131 / Form 16A heading found");
  }

  const contentLines = rawLines.filter((line) => !isRunningHeaderOrFooter(line));
  const hasCertificateStructure = contentLines.some(
    (line) =>
      /^Certificate\s*No\.?\b/i.test(line) ||
      /^Summary\s+of\s+payment\b/i.test(line) ||
      /^Total\s+TDS\b/i.test(line),
  );
  if (!hasCertificateStructure) {
    throw new Error("Not a TDS certificate: missing certificate number, payment table and total");
  }

  const warnings: string[] = [];
  const flatText = contentLines.join(" ");

  /* ------------------------------ identity ------------------------------ */

  // Certificate number and issue date live on the first-page meta row.
  let certificateNo = "";
  for (const line of contentLines) {
    const m = /^Certificate\s*No\.?\s*:?\s*(\S+)/i.exec(line);
    if (m) {
      certificateNo = m[1] ?? "";
      break;
    }
  }
  if (certificateNo.length === 0) warnings.push("Certificate number not found");

  let headerIssuedOn = "";
  let signatureIssuedOn = "";
  const updatedOnRe = new RegExp(String.raw`^Last\s+updated\s+on\s*:?\s*(${DATE_SRC})`, "i");
  const signatureDateRe = new RegExp(String.raw`^Date\s*:?\s*(${DATE_SRC})`, "i");
  for (const line of contentLines) {
    if (headerIssuedOn.length === 0) {
      const m = updatedOnRe.exec(line);
      if (m) headerIssuedOn = m[1] ?? "";
    }
    if (signatureIssuedOn.length === 0) {
      const m = signatureDateRe.exec(line);
      if (m) signatureIssuedOn = m[1] ?? "";
    }
  }
  const issuedOn = headerIssuedOn || signatureIssuedOn;
  if (issuedOn.length === 0) warnings.push("Issue date not found");
  if (headerIssuedOn.length > 0 && signatureIssuedOn.length > 0 && headerIssuedOn !== signatureIssuedOn) {
    warnings.push(
      `Issued date mismatch: header shows ${headerIssuedOn} but signature block shows ${signatureIssuedOn}`,
    );
  }

  // Details card labels.
  const blockRe = labelRegex("Name and address of the Deductor");
  const panDeductorRe = labelRegex("PAN of the Deductor");
  const tanDeductorRe = labelRegex("TAN of the Deductor");
  const dedNameRe = labelRegex("Name of the Deductee");
  const dedPanRe = labelRegex("PAN of the Deductee");
  const quarterRe = labelRegex("Quarter");
  const periodFromRe = labelRegex("Period from");
  const periodToRe = labelRegex("Period to");
  const detailLabelRes = [
    blockRe,
    panDeductorRe,
    tanDeductorRe,
    dedNameRe,
    dedPanRe,
    quarterRe,
    periodFromRe,
    periodToRe,
  ];

  const isSectionBoundary = (line: string): boolean =>
    /^(?:Summary\s+of\s+payment\b|Summary\s+of\s+tax\s+deducted\s+and\s+deposited\b|Sl\.|Total\b|Verification\b|Last\s+updated\s+on\b|I,\s)/i.test(
      line,
    );
  const isDetailLabel = (line: string): boolean => detailLabelRes.some((re) => re.test(line));

  /** Next line after a label, unless it is another label/boundary (then the value is missing). */
  const valueAfterLabel = (lines: string[], hit: LabelHit | null): string => {
    if (!hit) return "";
    if (hit.rest.length > 0) return hit.rest;
    const next = lines[hit.index + 1];
    if (next === undefined) return "";
    const trimmed = next.trim();
    return isDetailLabel(trimmed) || isSectionBoundary(trimmed) ? "" : trimmed;
  };

  /** Collect a block of plain text lines under a label until the next label / section. */
  const collectBlock = (lines: string[], labelRe: RegExp): string[] => {
    const hit = findLabel(lines, labelRe);
    if (!hit) return [];
    const entries: string[] = [];
    if (hit.rest.length > 0) entries.push(hit.rest);
    for (let i = hit.index + 1; i < lines.length; i += 1) {
      const line = lines[i] ?? "";
      if (isDetailLabel(line) || isSectionBoundary(line)) break;
      entries.push(line);
    }
    return entries;
  };

  // Deductor: the first line of the block is the name, the remaining lines are the address.
  // (The synthetic layout wraps long names/addresses at word boundaries without a marker, so the
  // name/address split follows the printed order: name first, address below it.)
  const deductorEntries = collectBlock(contentLines, blockRe);
  const deductorName = deductorEntries[0] ?? "";
  const deductorAddress = deductorEntries.slice(1).join(" ");
  if (deductorName.length === 0) warnings.push("Deductor name not found");
  if (deductorAddress.length === 0) warnings.push("Deductor address not found");

  const deductorPan = firstToken(valueAfterLabel(contentLines, findLabel(contentLines, panDeductorRe)));
  const deductorTan = firstToken(valueAfterLabel(contentLines, findLabel(contentLines, tanDeductorRe)));
  const deducteeName = collectBlock(contentLines, dedNameRe).join(" ");
  const deducteePan = firstToken(valueAfterLabel(contentLines, findLabel(contentLines, dedPanRe)));

  if (deductorPan.length === 0) warnings.push("Deductor PAN not found");
  else if (!PAN_RE.test(deductorPan)) warnings.push(`Invalid deductor PAN "${deductorPan}"`);
  if (deductorTan.length === 0) warnings.push("Deductor TAN not found");
  else if (!TAN_RE.test(deductorTan)) warnings.push(`Invalid deductor TAN "${deductorTan}"`);
  if (deducteeName.length === 0) warnings.push("Deductee name not found");
  if (deducteePan.length === 0) warnings.push("Deductee PAN not found");
  else if (!PAN_RE.test(deducteePan)) warnings.push(`Invalid deductee PAN "${deducteePan}"`);

  // Quarter.
  const quarterRaw = valueAfterLabel(contentLines, findLabel(contentLines, quarterRe));
  let quarter = "";
  {
    const m = /^(Q\d+\s+[A-Za-z]{2}\s*\d{4}-\d{2})\b/.exec(quarterRaw);
    if (m) quarter = m[1] ?? "";
    else if (quarterRaw.length > 0) quarter = quarterRaw;
    else {
      const f = /\b(Q\d+\s+[A-Za-z]{2}\s*\d{4}-\d{2})\b/i.exec(flatText);
      if (f) quarter = f[1] ?? "";
    }
  }
  if (quarter.length === 0) warnings.push("Quarter not found");

  // Period dates: tolerate the value being on the next line, inline, or sharing a line with
  // another column label after it.
  const readDateField = (label: string, labelRe: RegExp): string => {
    const hit = findLabel(contentLines, labelRe);
    if (hit) {
      const direct = DATE_RE.exec(hit.rest);
      if (direct) return direct[0];
      if (hit.rest.length === 0) {
        const next = contentLines[hit.index + 1] ?? "";
        if (!isDetailLabel(next) && !isSectionBoundary(next)) {
          const m = DATE_RE.exec(next);
          if (m) return m[0];
        }
      }
    }
    const inlineRe = new RegExp(String.raw`${escapeRegExp(label)}\s*:?\s*(${DATE_SRC})`, "i");
    for (const line of contentLines) {
      const m = inlineRe.exec(line);
      if (m) return m[1] ?? "";
    }
    return "";
  };
  const periodFrom = readDateField("Period from", periodFromRe);
  const periodTo = readDateField("Period to", periodToRe);
  if (periodFrom.length === 0) warnings.push("Period from date not found");
  if (periodTo.length === 0) warnings.push("Period to date not found");

  /* ------------------------------- tables ------------------------------- */

  const paymentRows = new Map<number, PaymentRow>();
  const paymentOrder: number[] = [];
  const depositRows = new Map<number, DepositRow>();
  const depositOrder: number[] = [];

  let barTotalTds: Paise | null = null;
  let paymentTotalPaid: Paise | null = null;
  let paymentTotalTds: Paise | null = null;
  let depositTotalTds: Paise | null = null;

  type Mode = "none" | "payment" | "deposit";
  let mode: Mode = "none";

  for (const line of contentLines) {
    // Section headings (including "(continued)" repeats on overflow pages).
    if (/^Summary\s+of\s+payment\b/i.test(line)) {
      mode = "payment";
      continue;
    }
    if (/^Summary\s+of\s+tax\s+deducted\s+and\s+deposited\b/i.test(line)) {
      mode = "deposit";
      continue;
    }
    // Repeated column headers ("Sl. ...").
    if (/^Sl\.?(?:\s|$)/i.test(line)) {
      if (/\bBSR\b/i.test(line) && /\bChallan\b/i.test(line)) mode = "deposit";
      else if (/\b(?:Amount\s+paid|Payment\s+code|Section|TDS)\b/i.test(line)) mode = "payment";
      continue;
    }
    // Closing "Total TDS" bar (must be checked before the table "Total" rows).
    if (/^Total\s+TDS\b/i.test(line)) {
      mode = "none";
      const rest = line.replace(/^Total\s+TDS\s*:?\s*/i, "");
      const values = parseMoneyList(rest);
      if (values.length > 0) barTotalTds = values[0] ?? null;
      continue;
    }
    // Table total rows.
    if (/^Total\b/i.test(line)) {
      const rest = line.replace(/^Total\b\s*:?\s*/i, "");
      const values = parseMoneyList(rest);
      if (mode === "payment") {
        if (values.length >= 2) {
          paymentTotalPaid = values[0] ?? null;
          paymentTotalTds = values[1] ?? null;
        } else if (values.length === 1) {
          paymentTotalTds = values[0] ?? null;
        }
      } else if (mode === "deposit") {
        if (values.length >= 1) depositTotalTds = values[0] ?? null;
      }
      mode = "none";
      continue;
    }

    if (mode === "payment") {
      const m = PAY_ROW_RE.exec(line);
      if (m) {
        const sl = Number.parseInt(m[1] ?? "", 10);
        const amountPaid = parsePaise(m[2] ?? "");
        const sectionOrCode = (m[3] ?? "").trim();
        const date = m[4] ?? "";
        const tds = parsePaise(m[5] ?? "");
        if (Number.isSafeInteger(sl) && amountPaid !== null && tds !== null && sectionOrCode.length > 0) {
          if (paymentRows.has(sl)) warnings.push(`Duplicate payment row for serial ${sl}`);
          else {
            paymentRows.set(sl, { sl, amountPaid, sectionOrCode, date, tds });
            paymentOrder.push(sl);
          }
        } else {
          warnings.push(`Malformed payment row: "${line}"`);
        }
      } else {
        warnings.push(`Unrecognised payment table line: "${line}"`);
        mode = "none";
      }
      continue;
    }

    if (mode === "deposit") {
      const m = DEP_ROW_RE.exec(line);
      if (m) {
        const sl = Number.parseInt(m[1] ?? "", 10);
        const bsrCode = nullishToken(m[2] ?? "");
        const challanSerial = nullishToken(m[3] ?? "");
        const amount = parsePaise(m[4] ?? "");
        const date = m[5] ?? "";
        if (Number.isSafeInteger(sl) && amount !== null) {
          if (depositRows.has(sl)) warnings.push(`Duplicate tax-deposit row for serial ${sl}`);
          else {
            depositRows.set(sl, { sl, bsrCode, challanSerial, amount, date });
            depositOrder.push(sl);
          }
        } else {
          warnings.push(`Malformed tax-deposit row: "${line}"`);
        }
      } else {
        warnings.push(`Unrecognised tax-deposit table line: "${line}"`);
        mode = "none";
      }
      continue;
    }
  }

  // Fallbacks if the "Total TDS" bar or verification line could not be read from a single line.
  if (barTotalTds === null) {
    const m = new RegExp(String.raw`Total\s+TDS\s*:?\s*${MONEY_CAP}`, "i").exec(flatText);
    if (m) barTotalTds = parsePaise(m[1] ?? "");
  }
  let verificationTotalTds: Paise | null = null;
  {
    const m = /certify\s+that\s+a\s+sum\s+of\s+Rs\.?\s*([\d,]+(?:\.\d{1,2})?)/i.exec(flatText);
    if (m) verificationTotalTds = parsePaise(m[1] ?? "");
  }

  /* ------------------------------- joining ------------------------------- */

  const lines: ParsedCertificate["lines"] = [];
  let sumPaid: Paise = 0;
  let sumTds: Paise = 0;
  let sumDeposited: Paise = 0;

  for (const sl of paymentOrder) {
    const pay = paymentRows.get(sl);
    if (!pay) continue;
    sumPaid += pay.amountPaid;
    sumTds += pay.tds;
    const dep = depositRows.get(sl);
    if (dep) {
      sumDeposited += dep.amount;
      if (dep.date !== pay.date) {
        warnings.push(`Line ${sl}: tax-deposit date ${dep.date} differs from payment date ${pay.date}`);
      }
      if (dep.amount !== pay.tds) {
        warnings.push(
          `Line ${sl}: tax deposited ${formatPaise(dep.amount)} differs from line TDS ${formatPaise(pay.tds)}`,
        );
      }
      lines.push({
        date: pay.date,
        amountPaid: pay.amountPaid,
        tds: pay.tds,
        sectionOrCode: pay.sectionOrCode,
        challanSerial: dep.challanSerial,
        bsrCode: dep.bsrCode,
      });
    } else {
      warnings.push(`Payment line ${sl} has no matching tax-deposit row`);
      lines.push({
        date: pay.date,
        amountPaid: pay.amountPaid,
        tds: pay.tds,
        sectionOrCode: pay.sectionOrCode,
        challanSerial: null,
        bsrCode: null,
      });
    }
  }
  for (const sl of depositOrder) {
    if (!paymentRows.has(sl)) warnings.push(`Tax-deposit row ${sl} has no matching payment line`);
  }
  if (paymentOrder.length === 0) warnings.push("No payment lines found in certificate");

  const totalTds: Paise = barTotalTds ?? depositTotalTds ?? paymentTotalTds ?? verificationTotalTds ?? 0;
  if (
    barTotalTds === null &&
    depositTotalTds === null &&
    paymentTotalTds === null &&
    verificationTotalTds === null
  ) {
    warnings.push("Total TDS not found in certificate");
  }

  // Totals validation: every printed total must agree with the lines and with each other.
  if (sumTds !== totalTds) {
    warnings.push(
      `TDS total mismatch: sum of line TDS ${formatPaise(sumTds)} does not equal certificate total ${formatPaise(totalTds)}`,
    );
  }
  if (depositRows.size > 0 && sumDeposited !== totalTds) {
    warnings.push(
      `TDS total mismatch: sum of deposited amounts ${formatPaise(sumDeposited)} does not equal certificate total ${formatPaise(totalTds)}`,
    );
  }
  if (paymentTotalTds !== null && paymentTotalTds !== totalTds) {
    warnings.push(
      `Summary of payment total TDS ${formatPaise(paymentTotalTds)} does not equal certificate total ${formatPaise(totalTds)}`,
    );
  }
  if (paymentTotalPaid !== null && paymentTotalPaid !== sumPaid) {
    warnings.push(
      `Summary of payment total amount paid ${formatPaise(paymentTotalPaid)} does not equal sum of line amounts ${formatPaise(sumPaid)}`,
    );
  }
  if (depositTotalTds !== null && depositTotalTds !== totalTds) {
    warnings.push(
      `Summary of tax deducted and deposited total ${formatPaise(depositTotalTds)} does not equal certificate total ${formatPaise(totalTds)}`,
    );
  }
  if (verificationTotalTds !== null && verificationTotalTds !== totalTds) {
    warnings.push(
      `Verification amount ${formatPaise(verificationTotalTds)} does not equal certificate total ${formatPaise(totalTds)}`,
    );
  }

  return {
    form,
    certificateNo,
    deductor: {
      name: deductorName,
      tan: deductorTan,
      pan: deductorPan,
      address: deductorAddress,
    },
    deducteePan,
    deducteeName,
    quarter,
    periodFrom,
    periodTo,
    issuedOn,
    lines,
    totalTds,
    warnings,
  };
};

export const parseCertificatePdf = async (bytes: Uint8Array): Promise<ParsedCertificate> => {
  const text = await pdfText(bytes);
  return parseCertificateText(text);
};
