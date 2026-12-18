/**
 * Form 131 / Form 16A TDS certificate PDF renderer.
 *
 * Renders a TRACES-style A4 certificate with pdf-lib using only the standard Helvetica /
 * Helvetica-Bold fonts (no external font files). Every figure printed comes from the certificate
 * input; the seeded Rng is consumed only for sub-point cosmetic jitter so content and pagination
 * do not depend on it.
 *
 * Text is drawn as real PDF text operators and the document is saved without object streams or
 * stream compression, so downstream text extraction (pdf.js / unpdf) recovers the full text.
 */
import { PDFArray, PDFContentStream, PDFDocument, PDFName, PDFRef, StandardFonts, rgb } from "pdf-lib";
import type { PDFFont, PDFPage } from "pdf-lib";
import type { Paise } from "@netgross/core/money.ts";
import type { TdsCertificate } from "@netgross/core/world/types.ts";
import type { Rng } from "../rng.ts";

/* --------------------------------- money --------------------------------- */

const ONES = [
  "Zero",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
] as const;

const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"] as const;

/** Indian numbering system, least-significant group first: 1,000; 1,00,000; 1,00,00,000; ... */
const INDIAN_GROUPS = ["", "Thousand", "Lakh", "Crore", "Arab", "Kharab", "Neel", "Padma", "Shankh"] as const;

const twoDigitWords = (n: number): string => {
  if (n < 20) return ONES[n] ?? "";
  const tens = TENS[Math.floor(n / 10)] ?? "";
  const unitIndex = n % 10;
  return unitIndex === 0 ? tens : `${tens} ${ONES[unitIndex] ?? ""}`;
};

const threeDigitWords = (n: number): string => {
  const hundred = Math.floor(n / 100);
  const rest = n % 100;
  const parts: string[] = [];
  if (hundred > 0) parts.push(`${ONES[hundred] ?? ""} Hundred`);
  if (rest > 0) parts.push(twoDigitWords(rest));
  return parts.join(" ");
};

/** Whole rupees (integer) to Indian-system words, without the trailing "Rupees". */
const rupeeIntegerWords = (value: number): string => {
  if (value === 0) return ONES[0];
  const groups: number[] = [value % 1000];
  let rest = Math.floor(value / 1000);
  while (rest > 0) {
    groups.push(rest % 100);
    rest = Math.floor(rest / 100);
  }
  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const group = groups[i] ?? 0;
    if (group === 0) continue;
    const name = INDIAN_GROUPS[i];
    if (name === undefined) throw new RangeError("amount is too large to write in words");
    const words = i === 0 ? threeDigitWords(group) : twoDigitWords(group);
    parts.push(name ? `${words} ${name}` : words);
  }
  return parts.join(" ");
};

/**
 * Integer paise to Indian-system amount in words.
 * e.g. 1234550 → "Twelve Thousand Three Hundred Forty Five Rupees and Fifty Paise".
 * Zero paise are omitted ("One Thousand Rupees"); sub-rupee amounts read "Zero Rupees and One Paise".
 */
export const rupeesInWords = (paise: Paise): string => {
  if (!Number.isSafeInteger(paise)) {
    throw new RangeError(`rupeesInWords expects integer paise, got ${String(paise)}`);
  }
  const negative = paise < 0;
  const abs = Math.abs(paise);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  let words = `${rupeeIntegerWords(whole)} ${whole === 1 ? "Rupee" : "Rupees"}`;
  if (frac > 0) words += ` and ${twoDigitWords(frac)} Paise`;
  return negative ? `Minus ${words}` : words;
};

/** Integer paise to Indian-grouped rupees with two decimals: 12345650 → "1,23,456.50". */
export const formatIndianPaise = (paise: Paise): string => {
  if (!Number.isSafeInteger(paise)) {
    throw new RangeError(`formatIndianPaise expects integer paise, got ${String(paise)}`);
  }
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

/* --------------------------------- fonts --------------------------------- */

// WinAnsi (cp1252) characters above U+007E that the standard fonts can encode.
const WIN_ANSI_EXTRA = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");

/** Make arbitrary input encodable in WinAnsi so a stray glyph can never throw mid-render. */
const sanitize = (raw: string): string => {
  let out = "";
  for (const ch of raw.normalize("NFC")) {
    const cp = ch.codePointAt(0) ?? 0;
    if (ch === "₹" || ch === "₨") {
      out += "Rs.";
      continue;
    }
    if (ch === "\u00a0" || ch === "\u2007" || ch === "\u202f") {
      out += " ";
      continue;
    }
    if (ch === "\u2010" || ch === "\u2011" || ch === "\u2212") {
      out += "-";
      continue;
    }
    if (cp < 0x20 || cp === 0x7f) {
      out += " ";
      continue;
    }
    if (cp <= 0x7e || (cp >= 0xa0 && cp <= 0xff) || WIN_ANSI_EXTRA.has(ch)) {
      out += ch;
    }
    // Anything else (Devanagari, emoji, ...) is dropped: standard fonts cannot encode it.
  }
  return out;
};

/* --------------------------------- layout -------------------------------- */

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN_X = 42;
const CONTENT_W = PAGE_W - MARGIN_X * 2;
/** Lowest y content may reach; the footer sits below this. */
const BOTTOM = 58;

const NAVY = rgb(0.078, 0.184, 0.325);
const INK = rgb(0.11, 0.13, 0.16);
const SUBTLE_INK = rgb(0.27, 0.31, 0.36);
const MUTED = rgb(0.4, 0.44, 0.5);
const RULE = rgb(0.78, 0.82, 0.87);
const GRID = rgb(0.85, 0.88, 0.91);
const CARD_BG = rgb(0.972, 0.978, 0.988);
const TABLE_HEAD_BG = rgb(0.918, 0.94, 0.965);
const TOTAL_BG = rgb(0.945, 0.957, 0.973);
const WHITE = rgb(1, 1, 1);

type PdfColor = ReturnType<typeof rgb>;
type Align = "left" | "center" | "right";

type TextOpts = {
  font: PDFFont;
  size: number;
  color?: PdfColor;
  align?: Align;
};

type Ctx = {
  doc: PDFDocument;
  reg: PDFFont;
  bold: PDFFont;
  cert: TdsCertificate;
  pages: PDFPage[];
  page: PDFPage;
  /** Top edge (y) of the next element to be placed on the current page. */
  y: number;
};

const safeWidth = (font: PDFFont, text: string, size: number): number =>
  font.widthOfTextAtSize(sanitize(text), size);

const put = (page: PDFPage, raw: string, x: number, y: number, opts: TextOpts): void => {
  const text = sanitize(raw);
  if (text.trim().length === 0) return;
  const width = opts.font.widthOfTextAtSize(text, opts.size);
  const align = opts.align ?? "left";
  const left = align === "right" ? x - width : align === "center" ? x - width / 2 : x;
  page.drawText(text, { x: left, y, size: opts.size, font: opts.font, color: opts.color ?? INK });
};

/** Greedy word wrap; hard-splits over-long tokens; optionally truncates with an ellipsis. */
const wrap = (
  raw: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
  maxLines?: number,
): string[] => {
  const clean = sanitize(raw).replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const lines: string[] = [];
  let current = "";
  for (const word of clean.split(" ")) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) {
      lines.push(current);
      current = "";
    }
    let rest = word;
    while (font.widthOfTextAtSize(rest, size) > maxWidth) {
      let cut = rest.length - 1;
      while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > maxWidth) cut -= 1;
      lines.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    current = rest;
  }
  if (current) lines.push(current);
  if (maxLines !== undefined && lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1] ?? "";
    while (last.length > 1 && font.widthOfTextAtSize(`${last}…`, size) > maxWidth) {
      last = last.slice(0, -1);
    }
    kept[maxLines - 1] = `${last.trimEnd()}…`;
    return kept;
  }
  return lines;
};

/** Single-line fit for table cells: truncates with an ellipsis only if it truly cannot fit. */
const fitLine = (raw: string, font: PDFFont, size: number, maxWidth: number): string => {
  const clean = sanitize(raw).replace(/\s+/g, " ").trim();
  if (font.widthOfTextAtSize(clean, size) <= maxWidth) return clean;
  let text = clean;
  while (text.length > 1 && font.widthOfTextAtSize(`${text}…`, size) > maxWidth) {
    text = text.slice(0, -1);
  }
  return `${text.trimEnd()}…`;
};

/* ------------------------------ page scaffold ----------------------------- */

const newPage = (ctx: Ctx): void => {
  const page = ctx.doc.addPage([PAGE_W, PAGE_H]);
  ctx.pages.push(page);
  ctx.page = page;

  // Compact running header for continuation pages.
  const heading = ctx.cert.form === "131" ? "FORM No. 131" : "FORM NO. 16A";
  page.drawRectangle({ x: 0, y: PAGE_H - 4, width: PAGE_W, height: 4, color: NAVY });
  put(page, `${heading} — Certificate No. ${ctx.cert.certificateNo}`, MARGIN_X, PAGE_H - 35, {
    font: ctx.bold,
    size: 9.6,
    color: NAVY,
  });
  put(page, "Continuation Sheet", MARGIN_X + CONTENT_W, PAGE_H - 35, {
    font: ctx.reg,
    size: 8,
    color: MUTED,
    align: "right",
  });
  page.drawLine({
    start: { x: MARGIN_X, y: PAGE_H - 44 },
    end: { x: MARGIN_X + CONTENT_W, y: PAGE_H - 44 },
    thickness: 0.8,
    color: NAVY,
  });
  ctx.y = PAGE_H - 62;
};

const stampFooters = (ctx: Ctx): void => {
  const total = ctx.pages.length;
  const { cert, reg } = ctx;
  ctx.pages.forEach((page, index) => {
    page.drawLine({
      start: { x: MARGIN_X, y: 41 },
      end: { x: MARGIN_X + CONTENT_W, y: 41 },
      thickness: 0.5,
      color: RULE,
    });
    put(
      page,
      `Form ${cert.form}  |  Certificate No. ${cert.certificateNo}  |  TAN ${cert.deductor.tan}`,
      MARGIN_X,
      29,
      { font: reg, size: 7.2, color: MUTED },
    );
    put(page, `Page ${index + 1} of ${total}`, MARGIN_X + CONTENT_W, 29, {
      font: reg,
      size: 7.2,
      color: MUTED,
      align: "right",
    });
  });
};

/* ----------------------------- first-page header --------------------------- */

const drawFirstPageHeader = (ctx: Ctx, titleNudge: number, ruleNudge: number): void => {
  const { page, cert, reg, bold } = ctx;
  const is131 = cert.form === "131";

  page.drawRectangle({ x: 0, y: PAGE_H - 7, width: PAGE_W, height: 7, color: NAVY });

  const title = is131 ? "FORM No. 131" : "FORM NO. 16A";
  const subtitle = is131
    ? "[See rule —] Certificate under section 395 of the Income-tax Act, 2025 for tax deducted at source"
    : "Certificate under section 203 of the Income-tax Act, 1961 for tax deducted at source";

  put(page, title, PAGE_W / 2, PAGE_H - 54 + titleNudge, {
    font: bold,
    size: 18.5,
    color: NAVY,
    align: "center",
  });
  const subSize = safeWidth(reg, subtitle, 9) <= CONTENT_W ? 9 : 8.2;
  put(page, subtitle, PAGE_W / 2, PAGE_H - 71 + titleNudge, {
    font: reg,
    size: subSize,
    color: MUTED,
    align: "center",
  });

  const ruleY = PAGE_H - 86 + ruleNudge;
  page.drawLine({
    start: { x: MARGIN_X, y: ruleY },
    end: { x: MARGIN_X + CONTENT_W, y: ruleY },
    thickness: 1.1,
    color: NAVY,
  });
  page.drawLine({
    start: { x: MARGIN_X, y: ruleY - 3 },
    end: { x: MARGIN_X + CONTENT_W, y: ruleY - 3 },
    thickness: 0.45,
    color: RULE,
  });

  const right = MARGIN_X + CONTENT_W;
  const metaBase = ruleY - 17;
  put(page, "Certificate No.", MARGIN_X, metaBase, { font: reg, size: 8.2, color: MUTED });
  const labelW = reg.widthOfTextAtSize("Certificate No.", 8.2);
  put(page, cert.certificateNo, MARGIN_X + labelW + 6, metaBase - 0.6, {
    font: bold,
    size: 10,
    color: INK,
  });
  const dateW = safeWidth(reg, cert.issuedOn, 9);
  put(page, "Last updated on", right - dateW - 5, metaBase, {
    font: reg,
    size: 8.2,
    color: MUTED,
    align: "right",
  });
  put(page, cert.issuedOn, right, metaBase - 0.6, { font: bold, size: 9, color: INK, align: "right" });

  ctx.y = metaBase - 14;
};

/* ------------------------------ details card ------------------------------ */

const drawDetailsCard = (ctx: Ctx): void => {
  const { cert, page, reg, bold } = ctx;
  const top = ctx.y;
  const pad = 11;
  const cardX = MARGIN_X;
  const dividerX = cardX + CONTENT_W * 0.56;
  const leftX = cardX + 12;
  const leftW = dividerX - leftX - 12;
  const rightX = dividerX + 12;
  const rightW = cardX + CONTENT_W - rightX - 12;

  const nameSize = 9.6;
  const addrSize = 8.6;
  const labelSize = 7.1;
  const valueSize = 9.2;
  const nameStep = 11.8;
  const addrStep = 10.8;

  const nameLines = wrap(cert.deductor.name, bold, nameSize, leftW, 2);
  const addrLines = wrap(cert.deductor.address, reg, addrSize, leftW, 3);
  const deducteeLines = wrap(cert.deducteeName, bold, nameSize, rightW, 2);

  // Left column: deductor name/address, then PAN and TAN side by side.
  const firstLabel = top - pad - 7;
  const dNameFirst = firstLabel - 13;
  const dNameLast = dNameFirst - Math.max(0, nameLines.length - 1) * nameStep;
  const dAddrFirst = dNameLast - 12.4;
  const dAddrLast = dAddrFirst - Math.max(0, addrLines.length - 1) * addrStep;
  const leftSubLabel = dAddrLast - 17;
  const leftSubValue = leftSubLabel - 13;

  // Right column: deductee name, PAN, then quarter and period side by side.
  const eNameFirst = firstLabel - 13;
  const eNameLast = eNameFirst - Math.max(0, deducteeLines.length - 1) * nameStep;
  const panLabel = eNameLast - 17;
  const panValue = panLabel - 13;
  const periodLabel = panValue - 17;
  const periodValue = periodLabel - 13;

  const bottom = Math.min(leftSubValue, periodValue) - pad;

  page.drawRectangle({
    x: cardX,
    y: bottom,
    width: CONTENT_W,
    height: top - bottom,
    color: CARD_BG,
    borderColor: RULE,
    borderWidth: 0.7,
  });
  page.drawLine({
    start: { x: dividerX, y: bottom + 8 },
    end: { x: dividerX, y: top - 8 },
    thickness: 0.6,
    color: RULE,
  });

  // Deductor
  put(page, "Name and address of the Deductor", leftX, firstLabel, { font: bold, size: labelSize, color: MUTED });
  nameLines.forEach((line, i) => {
    put(page, line, leftX, dNameFirst - i * nameStep, { font: bold, size: nameSize, color: INK });
  });
  addrLines.forEach((line, i) => {
    put(page, line, leftX, dAddrFirst - i * addrStep, { font: reg, size: addrSize, color: SUBTLE_INK });
  });
  put(page, "PAN of the Deductor", leftX, leftSubLabel, { font: bold, size: labelSize, color: MUTED });
  put(page, cert.deductor.pan, leftX, leftSubValue, { font: bold, size: valueSize, color: INK });
  const tanX = leftX + leftW * 0.5;
  put(page, "TAN of the Deductor", tanX, leftSubLabel, { font: bold, size: labelSize, color: MUTED });
  put(page, cert.deductor.tan, tanX, leftSubValue, { font: bold, size: valueSize, color: INK });

  // Deductee
  put(page, "Name of the Deductee", rightX, firstLabel, { font: bold, size: labelSize, color: MUTED });
  deducteeLines.forEach((line, i) => {
    put(page, line, rightX, eNameFirst - i * nameStep, { font: bold, size: nameSize, color: INK });
  });
  put(page, "PAN of the Deductee", rightX, panLabel, { font: bold, size: labelSize, color: MUTED });
  put(page, cert.deducteePan, rightX, panValue, { font: bold, size: valueSize, color: INK });

  const quarterW = rightW * 0.43;
  const fromW = rightW * 0.285;
  const toX = rightX + quarterW + fromW;
  put(page, "Quarter", rightX, periodLabel, { font: bold, size: labelSize, color: MUTED });
  put(page, fitLine(cert.quarter, bold, 9, quarterW - 4), rightX, periodValue, {
    font: bold,
    size: 9,
    color: INK,
  });
  put(page, "Period from", rightX + quarterW, periodLabel, { font: bold, size: labelSize, color: MUTED });
  put(page, fitLine(cert.periodFrom, reg, 8.9, fromW - 2), rightX + quarterW, periodValue, {
    font: reg,
    size: 8.9,
    color: INK,
  });
  put(page, "Period to", toX, periodLabel, { font: bold, size: labelSize, color: MUTED });
  put(page, fitLine(cert.periodTo, reg, 8.9, rightW - quarterW - fromW), toX, periodValue, {
    font: reg,
    size: 8.9,
    color: INK,
  });

  ctx.y = bottom - 4;
};

/* --------------------------------- tables --------------------------------- */

type Column = { header: string; width: number; align: Align };
type TableRow = { cells: string[]; total?: boolean };

const drawSectionHeading = (ctx: Ctx, title: string, continued: boolean): void => {
  const text = continued ? `${title} (continued)` : title;
  ctx.y -= 5;
  ctx.page.drawRectangle({ x: MARGIN_X, y: ctx.y - 11, width: 3, height: 11, color: NAVY });
  put(ctx.page, text, MARGIN_X + 9, ctx.y - 9.4, { font: ctx.bold, size: 10.2, color: NAVY });
  ctx.y -= 17;
};

const TABLE_HEAD_H = 22;

const drawTableHeader = (ctx: Ctx, columns: Column[]): void => {
  const { page, bold } = ctx;
  const top = ctx.y;
  const bottom = top - TABLE_HEAD_H;
  page.drawRectangle({
    x: MARGIN_X,
    y: bottom,
    width: CONTENT_W,
    height: TABLE_HEAD_H,
    color: TABLE_HEAD_BG,
  });
  let x = MARGIN_X;
  const size = 7.3;
  columns.forEach((col, i) => {
    const label = fitLine(col.header, bold, size, col.width - 8);
    const anchor = col.align === "right" ? x + col.width - 7 : col.align === "center" ? x + col.width / 2 : x + 6;
    put(page, label, anchor, bottom + (TABLE_HEAD_H - size) / 2 + 1.3, {
      font: bold,
      size,
      color: NAVY,
      align: col.align,
    });
    if (i > 0) {
      page.drawLine({
        start: { x, y: bottom },
        end: { x, y: top },
        thickness: 0.5,
        color: RULE,
      });
    }
    x += col.width;
  });
  const right = MARGIN_X + CONTENT_W;
  page.drawRectangle({
    x: MARGIN_X,
    y: bottom,
    width: CONTENT_W,
    height: TABLE_HEAD_H,
    borderColor: RULE,
    borderWidth: 0.6,
  });
  page.drawLine({ start: { x: MARGIN_X, y: bottom }, end: { x: right, y: bottom }, thickness: 0.9, color: NAVY });
  ctx.y = bottom;
};

const drawTableRow = (ctx: Ctx, columns: Column[], row: TableRow, height: number): void => {
  const { page, reg, bold } = ctx;
  const top = ctx.y;
  const bottom = top - height;
  const total = row.total === true;

  page.drawRectangle({
    x: MARGIN_X,
    y: bottom,
    width: CONTENT_W,
    height,
    color: total ? TOTAL_BG : WHITE,
  });

  const right = MARGIN_X + CONTENT_W;
  page.drawLine({
    start: { x: MARGIN_X, y: bottom },
    end: { x: right, y: bottom },
    thickness: total ? 0.9 : 0.45,
    color: total ? NAVY : GRID,
  });

  let x = MARGIN_X;
  columns.forEach((col, i) => {
    const raw = row.cells[i] ?? "";
    const font = total ? bold : reg;
    const size = total ? 8.4 : 8.5;
    const pad = 7;
    // The total row's first cell labels the row and runs left-aligned into the next column.
    const isTotalLabel = total && i === 0;
    const align: Align = isTotalLabel ? "left" : col.align;
    const text = isTotalLabel ? sanitize(raw) : fitLine(raw, font, size, Math.max(4, col.width - pad * 2));
    if (text.length > 0) {
      const anchor =
        align === "right" ? x + col.width - pad : align === "center" ? x + col.width / 2 : x + pad + (isTotalLabel ? 1 : 0);
      put(page, text, anchor, bottom + (height - size) / 2 + 1.5, { font, size, color: INK, align });
    }
    x += col.width;
    // Vertical grid line at the right edge of column i. The total row merges its label across
    // the first column boundary, so only that separator is omitted there.
    if ((i > 0 && i < columns.length - 1) || (i === 0 && !total)) {
      page.drawLine({ start: { x, y: bottom }, end: { x, y: top }, thickness: 0.45, color: GRID });
    }
  });

  page.drawLine({ start: { x: MARGIN_X, y: bottom }, end: { x: MARGIN_X, y: top }, thickness: 0.6, color: RULE });
  page.drawLine({ start: { x: right, y: bottom }, end: { x: right, y: top }, thickness: 0.6, color: RULE });

  ctx.y = bottom;
};

const drawTable = (ctx: Ctx, title: string, columns: Column[], rows: TableRow[], rowHeight = 18): void => {
  const headingH = 22;
  if (ctx.y - (headingH + TABLE_HEAD_H + rowHeight) < BOTTOM) {
    newPage(ctx);
  }
  drawSectionHeading(ctx, title, false);
  drawTableHeader(ctx, columns);
  for (const row of rows) {
    if (ctx.y - rowHeight < BOTTOM) {
      newPage(ctx);
      drawSectionHeading(ctx, title, true);
      drawTableHeader(ctx, columns);
    }
    drawTableRow(ctx, columns, row, rowHeight);
  }
};

/* ---------------------------- totals & signature --------------------------- */

const drawClosing = (ctx: Ctx): void => {
  const { cert, page, reg, bold } = ctx;
  const totalFmt = formatIndianPaise(cert.totalTds);
  const totalWords = rupeesInWords(cert.totalTds);
  const paragraph =
    `I, ${cert.deductor.name}, certify that a sum of Rs. ${totalFmt} (${totalWords}) has been deducted ` +
    `and deposited to the credit of the Central Government in respect of the deductee named above, ` +
    `and that the particulars stated in this certificate are true and correct.`;

  const paraSize = 8.8;
  const paraStep = 12.4;
  const paraLines = wrap(paragraph, reg, paraSize, CONTENT_W - 28, 8);
  const boxH = 41 + Math.max(0, paraLines.length - 1) * paraStep;
  const barH = 28;
  const sigNameLines = wrap(cert.deductor.name, bold, 9, 250, 2);
  const sigH = 23 + Math.max(0, sigNameLines.length - 1) * 11.5 + 26 + 12;
  const needed = 16 + barH + 14 + boxH + 18 + sigH + 8;
  if (ctx.y - needed < BOTTOM) {
    newPage(ctx);
  }

  // Total TDS bar
  ctx.y -= 16;
  const barTop = ctx.y;
  page.drawRectangle({ x: MARGIN_X, y: barTop - barH, width: CONTENT_W, height: barH, color: NAVY });
  put(page, "Total TDS", MARGIN_X + 12, barTop - 18, { font: bold, size: 10.2, color: WHITE });
  put(page, `Rs. ${totalFmt}`, MARGIN_X + CONTENT_W - 12, barTop - 18.4, {
    font: bold,
    size: 11.5,
    color: WHITE,
    align: "right",
  });
  ctx.y = barTop - barH;

  // Verification paragraph
  ctx.y -= 14;
  const boxTop = ctx.y;
  const boxBottom = boxTop - boxH;
  page.drawRectangle({
    x: MARGIN_X,
    y: boxBottom,
    width: CONTENT_W,
    height: boxH,
    color: CARD_BG,
    borderColor: RULE,
    borderWidth: 0.7,
  });
  page.drawRectangle({ x: MARGIN_X, y: boxBottom, width: 3, height: boxH, color: NAVY });
  put(page, "Verification", MARGIN_X + 14, boxTop - 14, { font: bold, size: 7.4, color: NAVY });
  paraLines.forEach((line, i) => {
    put(page, line, MARGIN_X + 14, boxTop - 28.5 - i * paraStep, { font: reg, size: paraSize, color: INK });
  });
  ctx.y = boxBottom;

  // Signature block
  ctx.y -= 18;
  const sigTop = ctx.y;
  put(page, `Date: ${cert.issuedOn}`, MARGIN_X, sigTop - 9, { font: reg, size: 8.6, color: INK });

  const sigRight = MARGIN_X + CONTENT_W;
  put(page, "For and on behalf of", sigRight, sigTop - 9, { font: reg, size: 8.2, color: MUTED, align: "right" });
  sigNameLines.forEach((line, i) => {
    put(page, line, sigRight, sigTop - 23 - i * 11.5, { font: bold, size: 9, color: INK, align: "right" });
  });
  const afterName = sigTop - 23 - Math.max(0, sigNameLines.length - 1) * 11.5;
  const lineY = afterName - 26;
  page.drawLine({
    start: { x: sigRight - 170, y: lineY },
    end: { x: sigRight, y: lineY },
    thickness: 0.6,
    color: MUTED,
  });
  put(page, "Authorised Signatory", sigRight, lineY - 12, { font: reg, size: 8.6, color: INK, align: "right" });
};

/* --------------------------------- render --------------------------------- */

/**
 * pdf-lib 1.17 always Flate-compresses page content streams (PDFContentStream extends
 * PDFFlateStream with encode=true) and offers no save() option to disable it. Flip the runtime
 * encode flag and drop /Filter on every page content stream before saving, so the text operators
 * live in plain, uncompressed streams. Must run before save() flushes (and populates) the cache.
 */
const uncompressContentStreams = (doc: PDFDocument, pages: PDFPage[]): void => {
  for (const page of pages) {
    const contents = page.node.Contents();
    if (!(contents instanceof PDFArray)) continue;
    for (let i = 0; i < contents.size(); i += 1) {
      const entry = contents.get(i);
      const stream = entry instanceof PDFRef ? doc.context.lookup(entry) : entry;
      if (stream instanceof PDFContentStream) {
        // `encode` is protected in pdf-lib's typings but is a plain runtime boolean.
        (stream as unknown as { encode: boolean }).encode = false;
        stream.dict.delete(PDFName.of("Filter"));
      }
    }
  }
};

/**
 * Render a Form 131 (Income-tax Act, 2025) or Form 16A (Income-tax Act, 1961) TDS certificate.
 * Returns the PDF bytes.
 */
export const renderCertificatePdf = async (cert: TdsCertificate, rng: Rng): Promise<Uint8Array> => {
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  doc.setTitle(`Form ${cert.form} ${cert.certificateNo}`);
  doc.setSubject(`TDS certificate Form ${cert.form} — ${cert.quarter}`);
  doc.setAuthor(cert.deductor.name);
  doc.setCreator("NetGross synthetic TDS certificate renderer");
  doc.setProducer("pdf-lib");

  // Cosmetic-only randomness: sub-point baseline / rule nudges, never content or geometry.
  const titleNudge = (rng.next() - 0.5) * 0.8;
  const ruleNudge = (rng.next() - 0.5) * 0.6;

  const firstPage = doc.addPage([PAGE_W, PAGE_H]);
  const ctx: Ctx = {
    doc,
    reg,
    bold,
    cert,
    pages: [firstPage],
    page: firstPage,
    y: PAGE_H,
  };

  drawFirstPageHeader(ctx, titleNudge, ruleNudge);
  ctx.y -= 10; // gap below meta row: ctx.y is now the top of the details card
  drawDetailsCard(ctx);
  ctx.y -= 6;

  const is131 = cert.form === "131";
  const codeLabel = is131 ? "Payment code" : "Section";
  // The serial column grows with the number of rows: 3-digit serials (100+) need 30pt, not 26.
  const slWidth = Math.max(26, 12 + 6 * String(cert.lines.length).length);
  const tdsWidth = CONTENT_W - slWidth - 152 - 96 - 106;
  const paymentColumns: Column[] = [
    { header: "Sl.", width: slWidth, align: "center" },
    { header: "Amount paid/credited (Rs.)", width: 152, align: "right" },
    { header: codeLabel, width: 96, align: "center" },
    { header: "Date of payment/credit", width: 106, align: "center" },
    { header: "TDS (Rs.)", width: tdsWidth, align: "right" },
  ];
  const depositColumns: Column[] = [
    { header: "Sl.", width: slWidth, align: "center" },
    { header: "BSR code", width: 122, align: "center" },
    { header: "Challan serial", width: 126, align: "center" },
    { header: "Amount (Rs.)", width: tdsWidth, align: "right" },
    { header: "Date", width: 106, align: "center" },
  ];

  const totalPaid = cert.lines.reduce((acc, line) => acc + line.amountPaid, 0);
  const dash = "—";

  const paymentRows: TableRow[] = cert.lines.map((line, i) => ({
    cells: [
      String(i + 1),
      formatIndianPaise(line.amountPaid),
      line.sectionOrCode,
      line.date,
      formatIndianPaise(line.tds),
    ],
  }));
  paymentRows.push({
    total: true,
    cells: ["Total", formatIndianPaise(totalPaid), "", "", formatIndianPaise(cert.totalTds)],
  });

  const depositRows: TableRow[] = cert.lines.map((line, i) => ({
    cells: [
      String(i + 1),
      (line.bsrCode ?? "").trim() || dash,
      (line.challanSerial ?? "").trim() || dash,
      formatIndianPaise(line.tds),
      line.date,
    ],
  }));
  depositRows.push({
    total: true,
    cells: ["Total", "", "", formatIndianPaise(cert.totalTds), ""],
  });

  drawTable(ctx, "Summary of payment", paymentColumns, paymentRows);
  ctx.y -= 8;
  drawTable(ctx, "Summary of tax deducted and deposited", depositColumns, depositRows);

  drawClosing(ctx);
  stampFooters(ctx);
  uncompressContentStreams(doc, ctx.pages);

  // No object streams and no Flate-compressed content streams, keeping the text trivially
  // extractable by pdf.js / unpdf (and any simpler extractor).
  return doc.save({ useObjectStreams: false });
};
