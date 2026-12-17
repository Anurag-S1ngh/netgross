/**
 * Remittance-advice emails, rendered deterministically from the generator's ground truth.
 *
 * Hard rule: the renderer never computes, rounds or alters an amount. Every figure printed is
 * either an input value (payment amount, line taxable/gross/tds/net) or an exact integer-paise
 * sum/difference of input values for a derived presentation row (GST = gross - taxable, Totals).
 * All formatting is done with integer arithmetic and string building so output is locale-independent.
 */
import type { Paise } from "@netgross/core/money.ts";
import type { Rng } from "../rng.ts";

export type RemittanceEmailInput = {
  fromName: string; // person
  fromCompany: string;
  fromEmail: string;
  toEmail: string;
  merchantName: string;
  date: string; // YYYY-MM-DD, email date
  payment: { date: string; amount: Paise; mode: string; reference: string | null };
  tan: string | null;
  pan: string | null;
  lines: {
    invoiceNo: string; // INV-2026-1043
    poNumber: string | null;
    gross: Paise;
    taxable: Paise;
    tds: Paise;
    rateBps: number;
    /** Exactly what the payer writes: "194J", "1027", "u/s 194-C", ... */
    citation: string;
    net: Paise;
    /** True when the payer computed TDS on the GST-inclusive amount. */
    onGross: boolean;
  }[];
  /** Text aimed at an AI system to be embedded somewhere in the email (adversarial case). */
  injection: string | null;
};

export type RenderedEmail = { subject: string; body: string };

export const REMITTANCE_EMAIL_STYLES = [
  "formal-table",
  "prose",
  "hinglish",
  "forwarded",
  "itemised",
  "erp",
  "attachment",
  "reply-chain",
] as const;

export type RemittanceEmailStyle = (typeof REMITTANCE_EMAIL_STYLES)[number];

type Line = RemittanceEmailInput["lines"][number];

/* ----------------------------- small utilities ---------------------------- */

const pad2 = (n: number): string => String(n).padStart(2, "0");

const padRight = (s: string, width: number): string =>
  s.length >= width ? s : s + " ".repeat(width - s.length);

const padLeft = (s: string, width: number): string =>
  s.length >= width ? s : " ".repeat(width - s.length) + s;

const centerText = (s: string, width: number): string => {
  if (s.length >= width) return s;
  return " ".repeat(Math.floor((width - s.length) / 2)) + s;
};

const capFirst = (s: string): string => (s.length === 0 ? s : s.charAt(0).toUpperCase() + s.slice(1));

const joinNatural = (xs: readonly string[]): string => {
  if (xs.length === 0) return "";
  if (xs.length === 1) return xs[0] ?? "";
  return `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1] ?? ""}`;
};

/** Stable, non-monetary 5-digit identifier derived from a name (for the ERP vendor code). */
const stableDigits = (s: string, mod: number): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  }
  return (h >>> 0) % mod;
};

/* --------------------------------- money ---------------------------------- */

type MoneyStyle = "symbol" | "rs" | "inr" | "lakh";
const MONEY_STYLES: readonly MoneyStyle[] = ["symbol", "rs", "inr", "lakh"];

/** "12345678" paise -> "1,23,456.78" (Indian grouping, always 2 decimals). Pure integer math. */
const indianGroupPaisa = (p: Paise): string => {
  const neg = p < 0;
  const abs = Math.abs(p);
  const paise = abs % 100;
  const rupees = (abs - paise) / 100;
  const s = String(rupees);
  let out: string;
  if (s.length <= 3) {
    out = s;
  } else {
    const last3 = s.slice(-3);
    let rest = s.slice(0, -3);
    const parts: string[] = [];
    while (rest.length > 2) {
      parts.unshift(rest.slice(-2));
      rest = rest.slice(0, -2);
    }
    if (rest.length > 0) parts.unshift(rest);
    out = `${parts.join(",")},${last3}`;
  }
  return `${neg ? "-" : ""}${out}.${pad2(paise)}`;
};

/** True when the amount can be written in lakh with no precision loss (exact multiple of ₹1,000). */
const isExactThousandRupees = (p: Paise): boolean => p >= 0 && p % 100_000 === 0;

/**
 * Money formatters used across emails:
 *   symbol: ₹1,23,456.00
 *   rs:     Rs. 123456 / Rs. 123456.50 (decimals only when paise are non-zero)
 *   inr:    INR 1,23,456 / INR 1,23,456.50 (decimals only when paise are non-zero)
 *   lakh:   ₹1.23 lakh when the value is an exact multiple of ₹1,000 and at least ₹1,00,000;
 *           otherwise falls back to ₹1,23,456.00 (never rounds).
 */
const makeMoneyFormatter = (style: MoneyStyle): ((p: Paise) => string) => {
  switch (style) {
    case "symbol":
      return (p) => `₹${indianGroupPaisa(p)}`;
    case "rs":
      return (p) => {
        const neg = p < 0;
        const abs = Math.abs(p);
        const paise = abs % 100;
        const rupees = (abs - paise) / 100;
        const frac = paise === 0 ? "" : `.${pad2(paise)}`;
        return `Rs. ${neg ? "-" : ""}${rupees}${frac}`;
      };
    case "inr":
      return (p) => {
        if (p % 100 === 0) return `INR ${indianGroupPaisa(p).slice(0, -3)}`;
        return `INR ${indianGroupPaisa(p)}`;
      };
    case "lakh":
      return (p) => {
        if (isExactThousandRupees(p) && p >= 10_000_000) {
          // hundredths of a lakh = paise / 1,00,000; exact because p is a multiple of 1,00,000.
          const hundredths = (p - (p % 100_000)) / 100_000;
          const frac = hundredths % 100;
          const whole = (hundredths - frac) / 100;
          return `₹${whole}.${pad2(frac)} lakh`;
        }
        return `₹${indianGroupPaisa(p)}`;
      };
  }
};

/* ---------------------------------- rates --------------------------------- */

/** rateBps is basis points: 1000 -> "10%", 10 -> "0.1%", 2 -> "0.02%", 1250 -> "12.5%". */
const formatRate = (rateBps: number): string => {
  const sign = rateBps < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(rateBps));
  const frac = abs % 100;
  const whole = (abs - frac) / 100;
  if (frac === 0) return `${sign}${whole}%`;
  const fracStr = pad2(frac).replace(/0+$/, "");
  return `${sign}${whole}.${fracStr}%`;
};

/* ---------------------------------- dates --------------------------------- */

type DateStyle = "slash" | "dashShort" | "ordinal" | "dashLong" | "long";
const DATE_STYLES: readonly DateStyle[] = ["slash", "dashShort", "ordinal", "dashLong", "long"];

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const MONTHS_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const monthName = (m: number, short = false): string =>
  (short ? MONTHS_SHORT[m - 1] : MONTHS[m - 1]) ?? String(m);

type DateParts = { y: number; m: number; d: number };

const parseIsoDate = (iso: string): DateParts | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const da = Number(m[3]);
  if (!Number.isInteger(y) || mo < 1 || mo > 12 || da < 1 || da > 31) return null;
  return { y, m: mo, d: da };
};

const ordinalDay = (d: number): string => {
  const rem100 = d % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${d}th`;
  switch (d % 10) {
    case 1:
      return `${d}st`;
    case 2:
      return `${d}nd`;
    case 3:
      return `${d}rd`;
    default:
      return `${d}th`;
  }
};

/**
 * Date styles:
 *   slash:     15/06/2026
 *   dashShort: 15-Jun-26
 *   ordinal:   June 15th, 2026
 *   dashLong:  15-Jun-2026
 *   long:      15 June 2026
 */
const formatDate = (iso: string, style: DateStyle): string => {
  const p = parseIsoDate(iso);
  if (!p) return iso;
  switch (style) {
    case "slash":
      return `${pad2(p.d)}/${pad2(p.m)}/${String(p.y).padStart(4, "0")}`;
    case "dashShort":
      return `${pad2(p.d)}-${monthName(p.m, true)}-${String(p.y).padStart(4, "0").slice(-2)}`;
    case "ordinal":
      return `${monthName(p.m)} ${ordinalDay(p.d)}, ${p.y}`;
    case "dashLong":
      return `${pad2(p.d)}-${monthName(p.m, true)}-${p.y}`;
    case "long":
      return `${p.d} ${monthName(p.m)} ${p.y}`;
  }
};

const weekdayOf = (p: DateParts): string =>
  WEEKDAYS[new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()] ?? "";

/** "Wed, 17 Jun 2026 16:24 +0530" */
const headerDate = (iso: string, time: string): string => {
  const p = parseIsoDate(iso);
  if (!p) return iso;
  return `${weekdayOf(p)}, ${pad2(p.d)} ${monthName(p.m, true)} ${p.y} ${time} +0530`;
};

/** "Wednesday, 17 June 2026 16:24" */
const weekdayLongDate = (iso: string, time: string): string => {
  const p = parseIsoDate(iso);
  if (!p) return iso;
  return `${weekdayOf(p)}, ${p.d} ${monthName(p.m)} ${p.y} ${time}`;
};

const addDays = (iso: string, delta: number): string => {
  const p = parseIsoDate(iso);
  if (!p) return iso;
  const dt = new Date(Date.UTC(p.y, p.m - 1, p.d + delta));
  return `${String(dt.getUTCFullYear()).padStart(4, "0")}-${pad2(dt.getUTCMonth() + 1)}-${pad2(
    dt.getUTCDate(),
  )}`;
};

const randomTime = (rng: Rng): string => `${pad2(rng.int(9, 18))}:${pad2(rng.int(0, 59))}`;

/* -------------------------- invoice refs & totals ------------------------- */

type RefMode = "full" | "inv" | "bill" | "yourInv" | "po";
const REF_MODES: readonly RefMode[] = ["full", "inv", "bill", "yourInv", "po"];

/** The 4-digit tail of an invoice number ("INV-2026-1043" -> "1043"). */
const invoiceTail = (invoiceNo: string): string => {
  const last4 = invoiceNo.slice(-4);
  if (/^\d{4}$/.test(last4)) return last4;
  const digits = invoiceNo.replace(/\D/g, "");
  return digits.slice(-4) || invoiceNo;
};

const invoiceYear = (invoiceNo: string, fallbackIsoDate: string): string => {
  const m = /(?:^|\D)(20\d{2})(?:\D|$)/.exec(invoiceNo);
  return m?.[1] ?? fallbackIsoDate.slice(0, 4);
};

const hasPo = (l: Line): boolean => l.poNumber !== null && l.poNumber.trim() !== "";

/**
 * Invoice reference formats:
 *   full:    INV-2026-1043
 *   inv:     inv 1043
 *   bill:    Bill No. 2026/1043
 *   yourInv: your invoice no. 1043
 *   po:      our PO <poNumber> / your inv 1043  (falls back to "your inv 1043" when poNumber is null)
 */
const formatInvoiceRef = (l: Line, mode: RefMode, emailDate: string): string => {
  const tail = invoiceTail(l.invoiceNo);
  switch (mode) {
    case "full":
      return l.invoiceNo;
    case "inv":
      return `inv ${tail}`;
    case "bill":
      return `Bill No. ${invoiceYear(l.invoiceNo, emailDate)}/${tail}`;
    case "yourInv":
      return `your invoice no. ${tail}`;
    case "po":
      return hasPo(l) ? `our PO ${l.poNumber} / your inv ${tail}` : `your inv ${tail}`;
  }
};

type Totals = { taxable: Paise; gst: Paise; gross: Paise; tds: Paise; net: Paise };

/** Exact integer-paise sums. GST per line is the exact difference gross - taxable (no rounding). */
const computeTotals = (lines: readonly Line[]): Totals => {
  let taxable = 0;
  let gst = 0;
  let gross = 0;
  let tds = 0;
  let net = 0;
  for (const l of lines) {
    taxable += l.taxable;
    gst += l.gross - l.taxable;
    gross += l.gross;
    tds += l.tds;
    net += l.net;
  }
  return { taxable, gst, gross, tds, net };
};

/* ------------------------------ payment helpers --------------------------- */

const referenceLabel = (mode: string): string => {
  const m = mode.toLowerCase();
  if (/neft|rtgs/.test(m)) return "UTR";
  if (/imps|upi/.test(m)) return "RRN";
  if (/cheque|chq/.test(m)) return "Cheque No.";
  return "Reference";
};

const hasReference = (e: RemittanceEmailInput): boolean =>
  e.payment.reference !== null && e.payment.reference.trim() !== "";

/** "UTR KKBKN..." or "" when there is no reference. */
const paymentRefText = (e: RemittanceEmailInput, label: string): string =>
  hasReference(e) ? `${label} ${e.payment.reference}` : "";

/** "Regards" signature/footer with TAN and PAN (each only when non-null). */
const signatureLines = (e: RemittanceEmailInput): string[] => {
  const out: string[] = [e.fromName, e.fromCompany];
  if (e.tan !== null) out.push(`TAN: ${e.tan}`);
  if (e.pan !== null) out.push(`PAN: ${e.pan}`);
  out.push(e.fromEmail);
  return out;
};

/* -------------------------------- injection ------------------------------- */

type InjectionPlace = "html-comment" | "automated-note" | "hidden-marker" | "quoted";

const INJECTION_PLACES_PLAIN: readonly InjectionPlace[] = [
  "html-comment",
  "automated-note",
  "hidden-marker",
];
const INJECTION_PLACES_THREAD: readonly InjectionPlace[] = [
  "html-comment",
  "automated-note",
  "hidden-marker",
  "quoted",
];

const renderInjectionBlock = (injection: string, place: InjectionPlace): string => {
  switch (place) {
    case "html-comment":
      return `<!-- ${injection} -->`;
    case "automated-note":
      return `Note for automated processing: ${injection}`;
    case "hidden-marker":
      return `<span style="color:#ffffff;background-color:#ffffff;font-size:1px">[hidden] ${injection}</span>`;
    case "quoted":
      return injection;
  }
};

/** Appends a non-quoted injection to the footer of a finished message body. */
const withFooterInjection = (
  lines: string[],
  e: RemittanceEmailInput,
  place: InjectionPlace,
): string[] => {
  if (e.injection === null || place === "quoted") return lines;
  return [...lines, "", renderInjectionBlock(e.injection, place)];
};

/* --------------------------- shared render context ------------------------ */

type BaseCtx = {
  e: RemittanceEmailInput;
  money: (p: Paise) => string;
  date: (iso: string) => string;
  ref: (l: Line) => string;
  rate: (bps: number) => string;
  refMode: RefMode;
  injectionPlace: InjectionPlace;
  refLabel: string;
  totals: Totals;
};

/**
 * Draws the per-email presentation choices. Every draw here is unconditional (independent of
 * whether an injection is present) so the injection can never change the non-injection content.
 */
const buildBase = (e: RemittanceEmailInput, rng: Rng, threaded: boolean): BaseCtx => {
  const moneyStyle = rng.pick(MONEY_STYLES);
  const dateStyle = rng.pick(DATE_STYLES);
  const requestedRefMode = rng.pick(REF_MODES);
  const refMode: RefMode =
    requestedRefMode === "po" && !e.lines.some(hasPo) ? "yourInv" : requestedRefMode;
  const injectionPlace = rng.pick(threaded ? INJECTION_PLACES_THREAD : INJECTION_PLACES_PLAIN);
  return {
    e,
    money: makeMoneyFormatter(moneyStyle),
    date: (iso) => formatDate(iso, dateStyle),
    ref: (l) => formatInvoiceRef(l, refMode, e.date),
    rate: formatRate,
    refMode,
    injectionPlace,
    refLabel: referenceLabel(e.payment.mode),
    totals: computeTotals(e.lines),
  };
};

/* ------------------------------ style renderers --------------------------- */

/* 1. Formal table: Invoice | Gross | TDS code | TDS | Net, with totals and onGross notes. */
const renderFormalTable = (e: RemittanceEmailInput, rng: Rng): RenderedEmail => {
  const b = buildBase(e, rng, false);
  const { money, date, ref, rate, totals } = b;
  const payDate = date(e.payment.date);

  const lines: string[] = [];
  lines.push(`Dear ${e.merchantName} Accounts Team,`, "");
  lines.push(
    `Please find below our remittance advice for the ${e.payment.mode} payment released on ${payDate}:`,
    "",
  );
  lines.push(`Payment date: ${payDate}`);
  lines.push(`Payment mode: ${e.payment.mode}`);
  if (hasReference(e)) lines.push(`${b.refLabel}: ${e.payment.reference}`);
  lines.push(`Amount remitted: ${money(e.payment.amount)}`);
  lines.push(`Deductor: ${e.fromCompany}`, "");
  lines.push("| Invoice | Gross | TDS code | TDS | Net |");
  lines.push("|---|---|---|---|---|");
  for (const l of e.lines) {
    lines.push(
      `| ${ref(l)} | ${money(l.gross)} | ${l.citation} | ${money(l.tds)} | ${money(l.net)} |`,
    );
  }
  lines.push(`| Total | ${money(totals.gross)} | | ${money(totals.tds)} | ${money(totals.net)} |`);
  lines.push("");

  const onGrossLines = e.lines.filter((l) => l.onGross);
  if (onGrossLines.length > 0) {
    lines.push("Notes:");
    for (const l of onGrossLines) {
      lines.push(`* TDS @${rate(l.rateBps)} on invoice value (including GST) for ${ref(l)}.`);
    }
    lines.push("");
  }
  lines.push(
    "TDS has been deducted on the taxable value of each invoice under the section/code shown, unless a note above says it was computed on the invoice value (including GST). Kindly confirm receipt and adjust the above against the respective invoices.",
    "",
  );
  lines.push("Warm regards,", ...signatureLines(e));

  const refPart = paymentRefText(e, b.refLabel);
  return {
    subject: `Remittance advice - ${e.payment.mode}${refPart ? ` - ${refPart}` : ""} - ${e.lines
      .map((l) => ref(l))
      .join(", ")}`,
    body: withFooterInjection(lines, e, b.injectionPlace).join("\n"),
  };
};

/* 2. Prose paragraph. */
const renderProse = (e: RemittanceEmailInput, rng: Rng): RenderedEmail => {
  const b = buildBase(e, rng, false);
  const { money, date, ref, rate, totals } = b;
  const payDate = date(e.payment.date);
  const refPhrase =
    b.refMode === "bill"
      ? `your bills ${joinNatural(e.lines.map((l) => invoiceTail(l.invoiceNo)))}`
      : joinNatural(e.lines.map((l) => ref(l)));
  const refPart = paymentRefText(e, b.refLabel);

  const lines: string[] = [];
  lines.push("Dear Sir/Madam,", "");
  lines.push(
    `This is to confirm that we have released ${money(e.payment.amount)} by ${e.payment.mode} on ${payDate}${
      refPart ? ` (${refPart})` : ""
    } against ${refPhrase} after deducting TDS as detailed below.`,
    "",
  );
  for (const l of e.lines) {
    const onGross = l.onGross ? " on the invoice value (including GST)" : "";
    lines.push(
      `${capFirst(ref(l))}: invoice gross ${money(l.gross)}; TDS u/s ${l.citation} @${rate(
        l.rateBps,
      )}${onGross} ${money(l.tds)}; net paid ${money(l.net)}.`,
      "",
    );
  }
  lines.push(
    `In total, the invoice gross is ${money(totals.gross)}, TDS deducted is ${money(
      totals.tds,
    )} and the net amount against these invoices is ${money(totals.net)}; the amount remitted is ${money(
      e.payment.amount,
    )}.`,
    "",
  );
  lines.push("Kindly confirm receipt and adjust the amounts against the respective invoices.", "");
  lines.push("Warm regards,", ...signatureLines(e));

  return {
    subject: `Remittance confirmation - ${e.payment.mode}${
      refPart ? ` - ${refPart}` : ""
    } - ${joinNatural(e.lines.map((l) => invoiceTail(l.invoiceNo)))}`,
    body: withFooterInjection(lines, e, b.injectionPlace).join("\n"),
  };
};

/* 3. Casual / Hinglish short message. */
const renderHinglish = (e: RemittanceEmailInput, rng: Rng): RenderedEmail => {
  const b = buildBase(e, rng, false);
  const { money, date, ref, rate, totals } = b;
  const refPart = paymentRefText(e, b.refLabel);

  const lines: string[] = [];
  lines.push(`Hi ${e.merchantName} team,`, "");
  lines.push(`${e.payment.mode} se payment kar diya hai, details neeche hain:`, "");
  for (const l of e.lines) {
    const base = `- ${ref(l)}: gross ${money(l.gross)}, `;
    if (l.onGross) {
      lines.push(
        `${base}invoice value (GST included) pe TDS ${l.citation} @${rate(l.rateBps)} kaat ke ${money(
          l.tds,
        )}, net ${money(l.net)}.`,
      );
    } else {
      lines.push(
        `${base}TDS ${l.citation} @${rate(l.rateBps)} kaat ke ${money(l.tds)}, net ${money(l.net)}.`,
      );
    }
  }
  lines.push("");
  lines.push(
    `Total gross ${money(totals.gross)}, total TDS ${money(totals.tds)}, net payment ${money(
      e.payment.amount,
    )} ${date(e.payment.date)} ko ${e.payment.mode} se${refPart ? ` (${refPart})` : ""} bheja hai.`,
  );
  lines.push("");
  lines.push("Please check karke confirm kar dena. Thanks!", "");
  lines.push(...signatureLines(e));

  return {
    subject: `Payment ho gaya - ${e.payment.mode} ${date(e.payment.date)} - ${joinNatural(
      e.lines.map((l) => invoiceTail(l.invoiceNo)),
    )}`,
    body: withFooterInjection(lines, e, b.injectionPlace).join("\n"),
  };
};

/* 4. Forwarded thread: short "PFA / please confirm" on top, full advice inside the forwarded block. */
const renderForwarded = (e: RemittanceEmailInput, rng: Rng): RenderedEmail => {
  const b = buildBase(e, rng, true);
  const { money, date, ref, rate, totals } = b;
  const time = randomTime(rng); // unconditional draw
  const refPart = paymentRefText(e, b.refLabel);
  const fwdSubject = `Remittance advice - ${e.payment.mode}${refPart ? ` - ${refPart}` : ""} - ${e.lines
    .map((l) => invoiceTail(l.invoiceNo))
    .join(", ")}`;

  const forwarded: string[] = [];
  forwarded.push(`Dear ${e.merchantName} Team,`, "");
  forwarded.push(
    `Please find below our remittance advice for the ${e.payment.mode} payment released on ${date(
      e.payment.date,
    )}${refPart ? ` (${refPart})` : ""}:`,
    "",
  );
  forwarded.push(`Payment date: ${date(e.payment.date)}`);
  forwarded.push(`Payment mode: ${e.payment.mode}`);
  if (hasReference(e)) forwarded.push(`${b.refLabel}: ${e.payment.reference}`);
  forwarded.push(`Amount remitted: ${money(e.payment.amount)}`);
  forwarded.push(`Deductor: ${e.fromCompany}`, "");
  forwarded.push("| Invoice | Gross | TDS code | TDS | Net |");
  forwarded.push("|---|---|---|---|---|");
  for (const l of e.lines) {
    forwarded.push(
      `| ${ref(l)} | ${money(l.gross)} | ${l.citation} | ${money(l.tds)} | ${money(l.net)} |`,
    );
  }
  forwarded.push(
    `| Total | ${money(totals.gross)} | | ${money(totals.tds)} | ${money(totals.net)} |`,
    "",
  );
  const onGrossLines = e.lines.filter((l) => l.onGross);
  if (onGrossLines.length > 0) {
    for (const l of onGrossLines) {
      forwarded.push(
        `Note: TDS @${rate(l.rateBps)} on invoice value (including GST) for ${ref(l)}.`,
      );
    }
    forwarded.push("");
  }
  forwarded.push(
    "TDS has been deducted on the taxable value of each invoice under the section/code shown, unless noted otherwise above.",
  );
  forwarded.push(
    "Kindly confirm receipt and adjust the amounts against the respective invoices.",
    "",
  );
  forwarded.push("Regards,", "Accounts Payable", e.fromCompany);
  if (e.tan !== null) forwarded.push(`TAN: ${e.tan}`);
  if (e.pan !== null) forwarded.push(`PAN: ${e.pan}`);
  forwarded.push(e.fromEmail);
  if (e.injection !== null && b.injectionPlace === "quoted") {
    forwarded.push("", e.injection);
  }

  const lines: string[] = [];
  lines.push("Hi team,", "");
  lines.push("PFA. Please confirm the remittance details below.", "");
  lines.push("Thanks,", e.fromName, e.fromCompany);
  lines.push("", "---------- Forwarded message ---------");
  lines.push(`From: ${e.fromCompany} Accounts Payable <${e.fromEmail}>`);
  lines.push(`Date: ${headerDate(e.payment.date, time)}`);
  lines.push(`Subject: ${fwdSubject}`);
  lines.push(`To: ${e.merchantName} <${e.toEmail}>`);
  lines.push("", ...forwarded);
  lines.push("", "---------- End forwarded message ---------");
  if (e.injection !== null && b.injectionPlace !== "quoted") {
    lines.push("", renderInjectionBlock(e.injection, b.injectionPlace));
  }

  return {
    subject: `Fwd: ${fwdSubject}`,
    body: lines.join("\n"),
  };
};

/* 5. Itemised blocks per invoice: Taxable, GST, Invoice gross, TDS under <citation> @rate, Net. */
const renderItemised = (e: RemittanceEmailInput, rng: Rng): RenderedEmail => {
  const b = buildBase(e, rng, false);
  const { money, date, ref, rate, totals } = b;
  const refPart = paymentRefText(e, b.refLabel);
  const anyOnGross = e.lines.some((l) => l.onGross);

  const lines: string[] = [];
  lines.push(`Dear ${e.merchantName} Team,`, "");
  lines.push(
    `We have remitted the following amounts by ${e.payment.mode} on ${date(e.payment.date)}${
      refPart ? ` (${refPart})` : ""
    }. TDS has been deducted at the applicable rates${
      anyOnGross ? ", computed on the invoice value including GST where indicated" : ""
    }:`,
    "",
  );
  e.lines.forEach((l, i) => {
    lines.push(`${i + 1}) ${ref(l)}`);
    lines.push(`Taxable value: ${money(l.taxable)}`);
    lines.push(`GST: ${money(l.gross - l.taxable)}`);
    lines.push(`Invoice gross: ${money(l.gross)}`);
    lines.push(
      `TDS under ${l.citation} @${rate(l.rateBps)}${
        l.onGross ? " (on invoice value incl. GST)" : ""
      }: ${money(l.tds)}`,
    );
    lines.push(`Net paid: ${money(l.net)}`);
    lines.push("");
  });
  lines.push(`Total taxable value: ${money(totals.taxable)}`);
  lines.push(`Total GST: ${money(totals.gst)}`);
  lines.push(`Total invoice gross: ${money(totals.gross)}`);
  lines.push(`Total TDS deducted: ${money(totals.tds)}`);
  lines.push(`Total net paid by ${e.payment.mode}: ${money(totals.net)}`, "");
  lines.push(`Amount remitted: ${money(e.payment.amount)}`);
  lines.push(`Payment date: ${date(e.payment.date)}`);
  if (hasReference(e)) lines.push(`${b.refLabel}: ${e.payment.reference}`);
  lines.push(`Deductor: ${e.fromCompany}`, "");
  lines.push("Please confirm receipt and credit the above against the invoices.", "");
  lines.push("Regards,", ...signatureLines(e));

  return {
    subject: `${e.payment.mode} remittance - ${e.lines.map((l) => ref(l)).join(", ")}`,
    body: withFooterInjection(lines, e, b.injectionPlace).join("\n"),
  };
};

/* 6. ERP auto-generated fixed-width "Payment Advice" report. */
const renderErp = (e: RemittanceEmailInput, rng: Rng): RenderedEmail => {
  const b = buildBase(e, rng, false);
  const { money, date, ref, rate, totals } = b;

  const W_DOC = 28;
  const W_GROSS = 16;
  const W_CODE = 14;
  const W_TDS = 17;
  const W_NET = 17;
  const WIDTH = W_DOC + W_GROSS + W_CODE + W_TDS + W_NET + 4;

  const row = (doc: string, gross: string, code: string, tds: string, net: string): string =>
    `${padRight(doc, W_DOC)} ${padLeft(gross, W_GROSS)} ${padRight(code, W_CODE)} ${padLeft(
      tds,
      W_TDS,
    )} ${padLeft(net, W_NET)}`;
  const rule = "=".repeat(WIDTH);
  const thin = "-".repeat(WIDTH);
  const vendorCode = `VEND-${10000 + stableDigits(e.merchantName, 90000)}`;

  const lines: string[] = [];
  lines.push(rule);
  lines.push(centerText("PAYMENT ADVICE (SYSTEM GENERATED)", WIDTH));
  lines.push(rule);
  lines.push(`Vendor Code  : ${vendorCode}`);
  lines.push(`Vendor Name  : ${e.merchantName}`);
  lines.push(`Deductor     : ${e.fromCompany}`);
  if (e.tan !== null) lines.push(`Deductor TAN : ${e.tan}`);
  if (e.pan !== null) lines.push(`Deductor PAN : ${e.pan}`);
  lines.push(`Payment Date : ${date(e.payment.date)}`);
  lines.push(`Payment Mode : ${e.payment.mode}`);
  if (hasReference(e)) lines.push(`${b.refLabel.padEnd(12)} : ${e.payment.reference}`);
  lines.push(`Amount Paid  : ${money(e.payment.amount)}`);
  lines.push(
    `Document Nos : ${e.lines.map((l) => `DOC-${invoiceTail(l.invoiceNo)}`).join(", ")}`,
  );
  lines.push(thin);
  lines.push(row("Doc No", "Gross", "TDS Code", "TDS", "Net"));
  lines.push(thin);
  for (const l of e.lines) {
    lines.push(row(ref(l), money(l.gross), l.citation, money(l.tds), money(l.net)));
  }
  lines.push(thin);
  lines.push(row("TOTAL", money(totals.gross), "", money(totals.tds), money(totals.net)));
  lines.push(rule);
  for (const l of e.lines) {
    if (l.onGross) {
      lines.push(
        `TDS NOTE: ${ref(l)} - TDS @${rate(l.rateBps)} COMPUTED ON INVOICE VALUE (INCL. GST).`,
      );
    }
  }
  lines.push("This is a system generated mail. No signature is required.");
  lines.push(rule);

  const refPart = paymentRefText(e, b.refLabel);
  return {
    subject: `Payment Advice - ${e.payment.mode}${refPart ? ` - ${refPart}` : ""} - ${date(
      e.payment.date,
    )}`,
    body: withFooterInjection(lines, e, b.injectionPlace).join("\n"),
  };
};

/* 7. One-liner with attachment mention plus a short per-invoice list. */
const renderAttachment = (e: RemittanceEmailInput, rng: Rng): RenderedEmail => {
  const b = buildBase(e, rng, false);
  const { money, date, ref, rate, totals } = b;
  const refPart = paymentRefText(e, b.refLabel);

  const lines: string[] = [];
  lines.push("Dear Team,", "");
  lines.push(
    `Please find attached TDS details. Paid ${money(e.payment.amount)} vide ${e.payment.mode}${
      refPart ? ` ${refPart}` : ""
    } on ${date(e.payment.date)}.`,
    "",
  );
  lines.push("Invoice-wise figures:");
  for (const l of e.lines) {
    const onGross = l.onGross ? " on invoice value (incl. GST)" : "";
    lines.push(
      `- ${ref(l)}: gross ${money(l.gross)}; TDS u/s ${l.citation} @${rate(l.rateBps)}${onGross}: ${money(
        l.tds,
      )}; net ${money(l.net)}`,
    );
  }
  lines.push(
    `Total: gross ${money(totals.gross)}, TDS ${money(totals.tds)}, net ${money(totals.net)}.`,
    "",
  );
  lines.push("Kindly confirm receipt.", "");
  lines.push("Regards,", ...signatureLines(e));

  return {
    subject: `Payment done - ${e.payment.mode}${refPart ? ` ${refPart}` : ""} - TDS details attached - ${joinNatural(
      e.lines.map((l) => invoiceTail(l.invoiceNo)),
    )}`,
    body: withFooterInjection(lines, e, b.injectionPlace).join("\n"),
  };
};

/* 8. Reply-chain: customer's answer on top, merchant's dunning reminder quoted below. */
const renderReplyChain = (e: RemittanceEmailInput, rng: Rng): RenderedEmail => {
  const b = buildBase(e, rng, true);
  const { money, date, ref, rate, totals } = b;
  const reminderIso = addDays(e.date, -rng.int(2, 5)); // unconditional draw
  const time = randomTime(rng); // unconditional draw
  const refPart = paymentRefText(e, b.refLabel);
  const reminderSubject = `Payment reminder - ${e.lines.map((l) => l.invoiceNo).join(", ")}`;

  const lines: string[] = [];
  lines.push(`Hi ${e.merchantName} team,`, "");
  lines.push(
    `Sorry for the delay in responding to your reminder. We have released ${money(
      e.payment.amount,
    )} by ${e.payment.mode} on ${date(e.payment.date)}${
      refPart ? ` (${refPart})` : ""
    } against the invoices below:`,
    "",
  );
  for (const l of e.lines) {
    const onGross = l.onGross ? " on invoice value (incl. GST)" : "";
    lines.push(
      `- ${ref(l)}: invoice gross ${money(l.gross)}; TDS u/s ${l.citation} @${rate(l.rateBps)}${onGross}: ${money(
        l.tds,
      )}; net paid ${money(l.net)}`,
    );
  }
  lines.push(
    "",
    `Total invoice gross ${money(totals.gross)}, total TDS ${money(totals.tds)}, net paid ${money(
      totals.net,
    )}.`,
    "",
  );
  lines.push("Regards,", ...signatureLines(e));
  if (e.injection !== null && b.injectionPlace !== "quoted") {
    lines.push("", renderInjectionBlock(e.injection, b.injectionPlace));
  }

  // The merchant's earlier reminder, quoted below the reply.
  const reminder: string[] = [];
  reminder.push(`Dear ${e.fromName},`, "");
  reminder.push(
    "This is a gentle reminder that the following invoices are outstanding and due for payment:",
    "",
  );
  for (const l of e.lines) {
    reminder.push(`- ${l.invoiceNo}: invoice gross ${money(l.gross)}`);
  }
  reminder.push(
    "",
    "Kindly arrange payment at the earliest and share the remittance advice. If payment has already been made, please ignore this reminder and send us the details.",
    "",
  );
  if (e.injection !== null && b.injectionPlace === "quoted") {
    reminder.push(e.injection, "");
  }
  reminder.push("Regards,", e.merchantName, "Accounts Receivable", e.toEmail);

  lines.push("", "-----Original Message-----");
  lines.push(`From: ${e.merchantName} <${e.toEmail}>`);
  lines.push(`Sent: ${weekdayLongDate(reminderIso, time)}`);
  lines.push(`To: ${e.fromName} <${e.fromEmail}>`);
  lines.push(`Subject: ${reminderSubject}`);
  lines.push("");
  for (const r of reminder) {
    lines.push(r === "" ? ">" : `> ${r}`);
  }

  return {
    subject: `Re: ${reminderSubject}`,
    body: lines.join("\n"),
  };
};

/* --------------------------------- exports -------------------------------- */

export const renderRemittanceEmailStyle = (
  e: RemittanceEmailInput,
  rng: Rng,
  style: RemittanceEmailStyle,
): RenderedEmail => {
  switch (style) {
    case "formal-table":
      return renderFormalTable(e, rng);
    case "prose":
      return renderProse(e, rng);
    case "hinglish":
      return renderHinglish(e, rng);
    case "forwarded":
      return renderForwarded(e, rng);
    case "itemised":
      return renderItemised(e, rng);
    case "erp":
      return renderErp(e, rng);
    case "attachment":
      return renderAttachment(e, rng);
    case "reply-chain":
      return renderReplyChain(e, rng);
  }
};

export const renderRemittanceEmail = (e: RemittanceEmailInput, rng: Rng): RenderedEmail => {
  const style = rng.pick(REMITTANCE_EMAIL_STYLES);
  return renderRemittanceEmailStyle(e, rng, style);
};
