/**
 * Bank-statement narrations as Indian banks actually print them.
 *
 * Every credit a merchant sees on its current-account statement is printed by the merchant's
 * bank in that bank's own layout: HDFC hyphenates and trails the UTR, ICICI keeps the line short
 * and slashes the remark in, SBI uses "BY TRANSFER-NEFT*...", Axis puts the remitter bank code
 * after the name, Kotak prints the payer before the UTR, and so on. The payer name and the
 * payer's remark are then mangled the way Indian banks mangle them: corporate suffixes
 * abbreviated ("PRIVATE LIMITED" → "PVT LTD" / "P LTD" / dropped), "&" spelled out or dropped,
 * spaces removed, occasional double spaces, and the whole line cut at the bank's field width
 * (50–100 characters, different per bank). The payment reference (UTR / RRN / cheque number)
 * always survives in the line: formats that print it early keep it there, and formats that
 * print it last shrink the payer and remark fields to fit instead of cutting the reference.
 *
 * The bank whose statement style is used (the "format") is the merchant's bank. The payer's bank
 * (the IFSC printed in the line, the trailing bank code and the UPI handle) is the remitting bank:
 * inferred from the UTR prefix for NEFT/RTGS and otherwise chosen at random.
 */
import type { Rail } from "@netgross/core/world/types.ts";
import type { Rng } from "../rng.ts";

export type NarrationInput = {
  rail: Exclude<Rail, "razorpay">;
  /** Payer name as the remitting bank has it (may differ from the customer's legal name). */
  payerName: string;
  reference: string;
  /** Free-text remark the payer typed, if any (e.g. "INV 1043 1051"); banks often truncate it. */
  remark: string | null;
  date: string;
};

export type NarrationRail = Exclude<Rail, "razorpay">;

/** Metadata for one bank's narration layout for one rail. */
export type BankFormat = {
  /** Stable id, e.g. "hdfc-neft". */
  id: string;
  /** 4-letter code of the bank whose statement style this is (the merchant's bank). */
  bank: string;
  bankName: string;
  rail: NarrationRail;
  /** Width of the bank's narration field: the rendered line never exceeds this. */
  maxLength: number;
};

export type NarrationResult = {
  narration: string;
  format: BankFormat;
  /** The (mangled, possibly truncated) payer fragment that actually appears in `narration`. */
  payerFragment: string;
};

/* --------------------------------- banks --------------------------------- */

type BankInfo = {
  readonly code: string;
  readonly name: string;
  readonly ifsc: string;
  readonly handles: readonly string[];
};

const BANKS: readonly BankInfo[] = [
  { code: "HDFC", name: "HDFC Bank", ifsc: "HDFC0000240", handles: ["okhdfcbank", "hdfcbank"] },
  { code: "ICIC", name: "ICICI Bank", ifsc: "ICIC0000104", handles: ["icici", "okicici"] },
  { code: "SBIN", name: "State Bank of India", ifsc: "SBIN0001234", handles: ["oksbi", "ybl"] },
  { code: "UTIB", name: "Axis Bank", ifsc: "UTIB0000123", handles: ["axl", "okaxis"] },
  { code: "KKBK", name: "Kotak Mahindra Bank", ifsc: "KKBK0000123", handles: ["kmbl", "kotak"] },
  { code: "BARB", name: "Bank of Baroda", ifsc: "BARB0BARODA", handles: ["barodampay", "okbob"] },
  { code: "PUNB", name: "Punjab National Bank", ifsc: "PUNB0DELHI1", handles: ["pnb", "okpnb"] },
];

const BANK_BY_CODE = new Map<string, BankInfo>(BANKS.map((b): [string, BankInfo] => [b.code, b]));

/** Remitter bank codes used as NEFT/RTGS UTR prefixes (a superset of the statement banks). */
const UTR_BANK_CODES = ["HDFC", "ICIC", "SBIN", "UTIB", "KKBK", "BARB", "PUNB", "CNRB", "YESB", "INDB", "IOBA", "MAHB"] as const;

const COMMON_UPI_HANDLES: readonly string[] = ["ybl", "okaxis", "oksbi", "okicici", "okhdfcbank", "paytm"];

type PartyBank = { readonly code: string; readonly ifsc: string; readonly handles: readonly string[] };

const fnv1a = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  }
  return h >>> 0;
};

/** A valid IFSC (4 letters + 0 + 6 alnum) for any 4-letter bank code. */
const ifscForCode = (code: string, salt: string): string => {
  const known = BANK_BY_CODE.get(code);
  if (known) {
    return known.ifsc;
  }
  const digits = String(fnv1a(`${code}:${salt}`) % 1_000_000).padStart(6, "0");
  return `${code}0${digits}`;
};

const inferBankFromRef = (rail: NarrationRail, ref: string): string | null => {
  if (rail !== "neft" && rail !== "rtgs") {
    return null;
  }
  const m = /^([A-Z]{4})[NR]/.exec(ref);
  return m?.[1] ?? null;
};

/** Remitting bank: from the UTR prefix when there is one, otherwise a random bank. */
const resolvePayerBank = (rail: NarrationRail, ref: string, rng: Rng): PartyBank => {
  const code = inferBankFromRef(rail, ref);
  if (code) {
    const known = BANK_BY_CODE.get(code);
    return {
      code,
      ifsc: known ? known.ifsc : ifscForCode(code, ref),
      handles: known ? known.handles : COMMON_UPI_HANDLES,
    };
  }
  const b = rng.pick(BANKS);
  return { code: b.code, ifsc: b.ifsc, handles: b.handles };
};

/* ------------------------------ name handling ----------------------------- */

/** Trailing corporate-status words that `normalisePayer` strips (and that banks abbreviate/drop). */
const SUFFIX_WORDS: ReadonlySet<string> = new Set(["PRIVATE", "PVT", "LIMITED", "LTD", "LLP", "P", "L", "INDIA"]);

/**
 * Inverse-ish helper for a matcher: uppercase, strip punctuation, collapse spaces, spell "&" as
 * "AND", and drop trailing corporate suffixes (PRIVATE LIMITED, PVT LTD, P LTD, LIMITED, LTD,
 * LLP, INDIA). "R&D Systems (India) Pvt. Ltd." → "R AND D SYSTEMS".
 */
export const normalisePayer = (name: string): string => {
  const tokens = name
    .toUpperCase()
    .replace(/&/g, " AND ")
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  while (tokens.length > 1 && SUFFIX_WORDS.has(tokens[tokens.length - 1] ?? "")) {
    tokens.pop();
  }
  return tokens.join(" ");
};

/** Uppercase name split into words, keeping "&" as its own token so it can be spelled out or dropped. */
const nameTokens = (raw: string): string[] =>
  raw
    .toUpperCase()
    .replace(/&/g, " & ")
    .replace(/[^A-Z0-9&]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

const endsWithTokens = (tokens: readonly string[], tail: readonly string[]): boolean => {
  if (tokens.length < tail.length) {
    return false;
  }
  const offset = tokens.length - tail.length;
  for (let i = 0; i < tail.length; i++) {
    if (tokens[offset + i] !== tail[i]) {
      return false;
    }
  }
  return true;
};

const pickWeighted = <T>(items: readonly { w: number; v: T }[], rng: Rng): T => {
  const total = items.reduce((sum, it) => sum + it.w, 0);
  let roll = rng.int(0, total - 1);
  for (const it of items) {
    if (roll < it.w) {
      return it.v;
    }
    roll -= it.w;
  }
  return (items[items.length - 1] as { w: number; v: T }).v;
};

const dropTrailingSuffixes = (tokens: readonly string[]): string[] => {
  const out = [...tokens];
  while (out.length > 1 && SUFFIX_WORDS.has(out[out.length - 1] ?? "")) {
    out.pop();
  }
  return out;
};

/** Rewrite the trailing corporate suffix into one of the forms Indian banks actually print. */
const applySuffixDamage = (tokens: readonly string[], rng: Rng): string[] => {
  const out = [...tokens];
  const cut = (n: number) => out.splice(out.length - n, n);
  const corpStyle = (): string =>
    pickWeighted(
      [
        { w: 35, v: "PVT LTD" },
        { w: 15, v: "P LTD" },
        { w: 10, v: "PVT" },
        { w: 10, v: "PRIVATE LIMITED" },
        { w: 30, v: "" },
      ],
      rng,
    );
  if (endsWithTokens(out, ["PRIVATE", "LIMITED"]) || endsWithTokens(out, ["PVT", "LIMITED"])) {
    cut(2);
    const style = corpStyle();
    if (style) {
      out.push(...style.split(" "));
    }
  } else if (endsWithTokens(out, ["PVT", "LTD"]) || endsWithTokens(out, ["P", "LTD"])) {
    cut(2);
    const style = corpStyle();
    if (style) {
      out.push(...style.split(" "));
    }
  } else if (endsWithTokens(out, ["LIMITED"])) {
    cut(1);
    if (rng.chance(0.65)) {
      out.push("LTD");
    }
  } else if (endsWithTokens(out, ["LLP"])) {
    if (rng.chance(0.3)) {
      cut(1);
    }
  } else if (endsWithTokens(out, ["LTD"])) {
    if (rng.chance(0.3)) {
      cut(1);
    }
  } else if (endsWithTokens(out, ["PVT"])) {
    if (rng.chance(0.3)) {
      cut(1);
    }
  }
  // A trailing "INDIA" is often dropped along with the suffix ("... (INDIA) PVT LTD" → "... PVT LTD" / "...").
  if (out.length > 1 && out[out.length - 1] === "INDIA" && rng.chance(0.2)) {
    out.pop();
  }
  return out.length > 0 ? out : [...tokens];
};

/**
 * Payer name as the remitting bank transmits it: uppercase, suffix abbreviated or dropped,
 * "&" → "AND" (occasionally dropped), spaces occasionally stripped, occasional double space.
 */
const manglePayer = (raw: string, rng: Rng): string => {
  const base = nameTokens(raw);
  if (base.length === 0) {
    return "UNKNOWN";
  }

  const stripSpaces = rng.chance(0.06);
  const dropAmp = rng.chance(0.08);
  let tokens = base
    .filter((t) => t !== "&" || !dropAmp)
    .map((t) => (t === "&" ? "AND" : t));
  if (tokens.length === 0) {
    tokens = ["UNKNOWN"];
  }

  // Space-stripped names always lose their suffix too ("ACMEINDUSTRIES", never "ACMEINDUSTRIESPVT").
  const out = stripSpaces ? dropTrailingSuffixes(tokens) : applySuffixDamage(tokens, rng);
  const clean = out.length > 0 ? out : tokens;
  let s = clean.join(stripSpaces ? "" : " ");

  if (!stripSpaces && rng.chance(0.05)) {
    const spaces: number[] = [];
    for (let i = 0; i < s.length; i++) {
      if (s[i] === " ") {
        spaces.push(i);
      }
    }
    if (spaces.length > 0) {
      const at = rng.pick(spaces);
      s = `${s.slice(0, at)}  ${s.slice(at + 1)}`;
    }
  }
  return s.length > 0 ? s : "UNKNOWN";
};

/**
 * Payer remark as printed: punctuation becomes spaces, uppercase, unless a bank keeps the
 * payer's casing (some UPI narrations). Occasionally a double space; truncation is done by the format.
 */
const cleanRemark = (raw: string | null, rng: Rng, preserveCaseChance: number): string | null => {
  if (!raw) {
    return null;
  }
  const collapsed = raw.trim().replace(/[^A-Za-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  if (!collapsed) {
    return null;
  }
  const keepCase = rng.chance(preserveCaseChance);
  let s = keepCase ? collapsed : collapsed.toUpperCase();
  if (s.includes(" ") && rng.chance(0.04)) {
    const at = s.indexOf(" ");
    s = `${s.slice(0, at)}  ${s.slice(at + 1)}`;
  }
  return s;
};

const VPA_STOPWORDS: ReadonlySet<string> = new Set(["private", "pvt", "limited", "ltd", "llp", "india", "and"]);

/** A plausible UPI id for the payer, on a handle belonging to the payer's bank. */
const vpaFor = (rawPayer: string, bank: PartyBank, rng: Rng): string => {
  const words = rawPayer
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !VPA_STOPWORDS.has(w));
  const first = words[0] ?? "customer";
  const second = words[1];
  const mode = rng.int(0, 3);
  let local = first;
  if (mode === 1 && second) {
    local = `${first}${second}`;
  } else if (mode === 2 && second) {
    local = `${first}.${second}`;
  } else if (mode === 3) {
    local = `${first}${rng.int(10, 99)}`;
  }
  local = local.replace(/[^a-z0-9.]/g, "") || "customer";
  return `${local}@${rng.pick(bank.handles)}`;
};

/* ------------------------------ layout helpers ----------------------------- */

type Ctx = {
  payer: string;
  remark: string | null;
  vpa: string;
  ifsc: string;
  bankCode: string;
  utr: string;
  rrn: string;
  chq: string;
};

type FormatDef = BankFormat & {
  render: (c: Ctx) => string;
  /** The payer-name fragment as it appears in the finished narration (for matchers and tests). */
  extractPayer: (narration: string) => string | null;
};

/** Cut `s` to at most `max` characters; trailing spaces left by the cut are trimmed. */
const clip = (s: string, max: number): string => {
  if (max <= 0) {
    return "";
  }
  return (s.length <= max ? s : s.slice(0, max)).replace(/ +$/, "");
};

/**
 * Pack "<payer>" or "<payer><sep><remark>" into `budget` characters.
 * Within the caps the full payer and remark are printed; on overflow the remark keeps its
 * (capped) text and the payer is cut, never below `minName` (then the remark is cut instead).
 */
const packNameRemark = (
  payer: string,
  remark: string | null,
  sep: string,
  budget: number,
  nameCap: number,
  remarkCap: number,
  minName: number,
  minRemark = 3,
): string => {
  const n = clip(payer, Math.min(nameCap, Math.max(0, budget)));
  if (!remark || budget <= 0) {
    return n;
  }
  const r = clip(remark, remarkCap);
  if (n.length + sep.length + r.length <= budget) {
    return r ? n + sep + r : n;
  }
  const nameRoom = budget - sep.length - r.length;
  if (nameRoom >= Math.min(minName, n.length)) {
    const n2 = clip(n, nameRoom);
    if (n2) {
      return n2 + sep + r;
    }
  }
  const n3 = clip(n, Math.min(minName, budget - sep.length - minRemark));
  const remarkRoom = budget - sep.length - n3.length;
  if (n3 && remarkRoom >= Math.min(minRemark, r.length)) {
    const r3 = clip(r, remarkRoom);
    if (r3) {
      return n3 + sep + r3;
    }
  }
  return n;
};

/** Append an optional trailing field (remark) into whatever room is left before `max`. */
const appendTail = (
  head: string,
  sep: string,
  tail: string | null,
  max: number,
  minTail = 2,
  tailCap = 14,
): string => {
  if (!tail) {
    return head.slice(0, max);
  }
  const room = max - head.length - sep.length;
  if (room < Math.min(minTail, tail.length)) {
    return head.slice(0, max);
  }
  const t = clip(tail, Math.min(room, tailCap));
  return t ? head + sep + t : head.slice(0, max);
};

const part = (s: string, sep: string, index: number): string | null => {
  const v = s.split(sep)[index];
  return v !== undefined && v.length > 0 ? v : null;
};

const before = (s: string | null, sep: string): string | null => {
  if (s === null) {
    return null;
  }
  const i = s.indexOf(sep);
  const out = i < 0 ? s : s.slice(0, i);
  return out.length > 0 ? out : null;
};

/** ICICI NEFT/RTGS: "NEFT-<UTR>-<PAYER>[/<REMARK>]". */
const iciciWirePayer = (s: string, head: string): string | null => {
  if (!s.startsWith(head)) {
    return null;
  }
  const first = s.slice(head.length).split("/")[0] ?? "";
  const dash = first.indexOf("-");
  if (dash < 0) {
    return null;
  }
  const payer = first.slice(dash + 1);
  return payer.length > 0 ? payer : null;
};

/** "CHQ DEP <6-digit cheque no> <PAYER>". */
const afterChqDepSpace = (s: string): string | null => {
  const m = /^CHQ DEP \d{6} (.+)$/.exec(s);
  return m?.[1] ?? null;
};

const sbiChequePayer = (s: string): string | null => {
  const m = /^BY CLEARING-CHQ \d{6}-(.+)$/.exec(s);
  return m?.[1] ?? null;
};

/* --------------------------------- formats -------------------------------- */

const FORMAT_DEFS: readonly FormatDef[] = [
  /* ------------------------------- HDFC Bank ------------------------------ */
  {
    id: "hdfc-neft",
    bank: "HDFC",
    bankName: "HDFC Bank",
    rail: "neft",
    maxLength: 100,
    // NEFT CR-ICIC0000104-ACME INDUSTRIES PVT LTD-KESAR ANALYTICS PVT-ICICN52026061512345678
    render: (c) => `NEFT CR-${c.ifsc}-${packNameRemark(c.payer, c.remark, "-", 57, 42, 26, 20)}-${c.utr}`,
    extractPayer: (s) => part(s, "-", 2),
  },
  {
    id: "hdfc-rtgs",
    bank: "HDFC",
    bankName: "HDFC Bank",
    rail: "rtgs",
    maxLength: 100,
    // RTGS CR-UTIB0000123-ACME INDUSTRIES PVT LTD-INV 1043-UTIBR52026061512345678
    render: (c) => `RTGS CR-${c.ifsc}-${packNameRemark(c.payer, c.remark, "-", 57, 44, 24, 20)}-${c.utr}`,
    extractPayer: (s) => part(s, "-", 2),
  },
  {
    id: "hdfc-imps",
    bank: "HDFC",
    bankName: "HDFC Bank",
    rail: "imps",
    maxLength: 80,
    // IMPS-ICIC0000104-ACME INDUSTRIES PVT LTD-INV 1043-612345678901
    render: (c) => `IMPS-${c.ifsc}-${packNameRemark(c.payer, c.remark, "-", 50, 32, 20, 16)}-${c.rrn}`,
    extractPayer: (s) => part(s, "-", 2),
  },
  {
    id: "hdfc-upi",
    bank: "HDFC",
    bankName: "HDFC Bank",
    rail: "upi",
    maxLength: 80,
    // UPI-ACME INDUSTRIES PVT LTD-acme@okhdfcbank-612345678901-PAYMENT FOR
    render: (c) => {
      const head = `UPI-${clip(c.payer, 26)}-${clip(c.vpa, 22)}-${c.rrn}`;
      return appendTail(head, "-", c.remark, 80, 2, 12);
    },
    extractPayer: (s) => part(s, "-", 1),
  },
  {
    id: "hdfc-cheque",
    bank: "HDFC",
    bankName: "HDFC Bank",
    rail: "cheque",
    maxLength: 60,
    // CLG/ACME INDUSTRIES PVT LTD/000123/ICIC
    render: (c) => `CLG/${clip(c.payer, 44)}/${c.chq}/${c.bankCode}`,
    extractPayer: (s) => part(s, "/", 1),
  },

  /* ------------------------------- ICICI Bank ------------------------------ */
  {
    id: "icici-neft",
    bank: "ICIC",
    bankName: "ICICI Bank",
    rail: "neft",
    maxLength: 55,
    // NEFT-ICICN52026061512345678-ACME INDUSTRI/INV 1043 1051
    render: (c) => `NEFT-${c.utr}-${packNameRemark(c.payer, c.remark, "/", 27, 22, 16, 13)}`,
    extractPayer: (s) => iciciWirePayer(s, "NEFT-"),
  },
  {
    id: "icici-rtgs",
    bank: "ICIC",
    bankName: "ICICI Bank",
    rail: "rtgs",
    maxLength: 60,
    // RTGS-UTIBR52026061512345678-ACME INDUSTRIES PV/INV 1043 1051
    render: (c) => `RTGS-${c.utr}-${packNameRemark(c.payer, c.remark, "/", 32, 24, 16, 15)}`,
    extractPayer: (s) => iciciWirePayer(s, "RTGS-"),
  },
  {
    id: "icici-imps",
    bank: "ICIC",
    bankName: "ICICI Bank",
    rail: "imps",
    maxLength: 60,
    // IMPS/P2A/612345678901/ACME INDUSTRIES PVT/INV 1043 1051 1060
    render: (c) => `IMPS/P2A/${c.rrn}/${packNameRemark(c.payer, c.remark, "/", 38, 24, 18, 16)}`,
    extractPayer: (s) => part(s, "/", 3),
  },
  {
    id: "icici-upi",
    bank: "ICIC",
    bankName: "ICICI Bank",
    rail: "upi",
    maxLength: 50,
    // UPI/612345678901/ACME INDUS/acme@icici/Payment for
    render: (c) => {
      const withRemark = c.remark !== null;
      const head = `UPI/${c.rrn}/${clip(c.payer, withRemark ? 10 : 12)}/${clip(c.vpa, withRemark ? 13 : 14)}`;
      return appendTail(head, "/", c.remark, 50, 3, 12);
    },
    extractPayer: (s) => part(s, "/", 2),
  },
  {
    id: "icici-cheque",
    bank: "ICIC",
    bankName: "ICICI Bank",
    rail: "cheque",
    maxLength: 50,
    // CHQ DEP 000123 ACME INDUSTRIES PRIVATE LIMITED
    render: (c) => `CHQ DEP ${c.chq} ${clip(c.payer, 35)}`,
    extractPayer: afterChqDepSpace,
  },

  /* --------------------------- State Bank of India ------------------------- */
  {
    id: "sbin-neft",
    bank: "SBIN",
    bankName: "State Bank of India",
    rail: "neft",
    maxLength: 60,
    // BY TRANSFER-NEFT*ICIC0000104*ICICN52026061512345678*ACME IND
    render: (c) => {
      const head = `BY TRANSFER-NEFT*${c.ifsc}*${c.utr}*`;
      return head + clip(c.payer, Math.max(0, 60 - head.length));
    },
    extractPayer: (s) => part(s, "*", 3),
  },
  {
    id: "sbin-rtgs",
    bank: "SBIN",
    bankName: "State Bank of India",
    rail: "rtgs",
    maxLength: 65,
    // BY TRANSFER-RTGS*UTIB0000123*UTIBR52026061512345678*ACME INDUSTRI
    render: (c) => {
      const head = `BY TRANSFER-RTGS*${c.ifsc}*${c.utr}*`;
      return head + clip(c.payer, Math.max(0, 65 - head.length));
    },
    extractPayer: (s) => part(s, "*", 3),
  },
  {
    id: "sbin-imps",
    bank: "SBIN",
    bankName: "State Bank of India",
    rail: "imps",
    maxLength: 65,
    // BY TRANSFER-IMPS*612345678901*ACME INDUSTRIES PVT LTD*INV 1043 10
    render: (c) => `BY TRANSFER-IMPS*${c.rrn}*${packNameRemark(c.payer, c.remark, "*", 35, 24, 12, 14)}`,
    extractPayer: (s) => part(s, "*", 2),
  },
  {
    id: "sbin-upi",
    bank: "SBIN",
    bankName: "State Bank of India",
    rail: "upi",
    maxLength: 60,
    // BY TRANSFER-UPI*612345678901*ACME INDUSTRIES PVT*PAYMENT FO
    render: (c) => `BY TRANSFER-UPI*${c.rrn}*${packNameRemark(c.payer, c.remark, "*", 30, 20, 10, 12)}`,
    extractPayer: (s) => part(s, "*", 2),
  },
  {
    id: "sbin-cheque",
    bank: "SBIN",
    bankName: "State Bank of India",
    rail: "cheque",
    maxLength: 55,
    // BY CLEARING-CHQ 000123-ACME INDUSTRIES PRIVATE LIMITED
    render: (c) => `BY CLEARING-CHQ ${c.chq}-${clip(c.payer, 32)}`,
    extractPayer: sbiChequePayer,
  },

  /* -------------------------------- Axis Bank ------------------------------ */
  {
    id: "utib-neft",
    bank: "UTIB",
    bankName: "Axis Bank",
    rail: "neft",
    maxLength: 60,
    // NEFT/ICICN52026061512345678/ACME INDUSTRIES/ICIC/INV 1043
    render: (c) => {
      const base = `NEFT/${c.utr}/${clip(c.payer, c.remark ? 18 : 24)}/${c.bankCode}`;
      return appendTail(base, "/", c.remark, 60, 3, 14);
    },
    extractPayer: (s) => part(s, "/", 2),
  },
  {
    id: "utib-rtgs",
    bank: "UTIB",
    bankName: "Axis Bank",
    rail: "rtgs",
    maxLength: 60,
    // RTGS/UTIBR52026061512345678/ACME INDUSTRIES PVT/UTIB/INV 1043
    render: (c) => {
      const base = `RTGS/${c.utr}/${clip(c.payer, c.remark ? 18 : 24)}/${c.bankCode}`;
      return appendTail(base, "/", c.remark, 60, 3, 14);
    },
    extractPayer: (s) => part(s, "/", 2),
  },
  {
    id: "utib-imps",
    bank: "UTIB",
    bankName: "Axis Bank",
    rail: "imps",
    maxLength: 60,
    // IMPS/P2A/612345678901/ACME INDUSTRIES PVT/ICIC/INV 1043 1051
    render: (c) => {
      const base = `IMPS/P2A/${c.rrn}/${clip(c.payer, c.remark ? 18 : 26)}/${c.bankCode}`;
      return appendTail(base, "/", c.remark, 60, 3, 14);
    },
    extractPayer: (s) => part(s, "/", 3),
  },
  {
    id: "utib-upi",
    bank: "UTIB",
    bankName: "Axis Bank",
    rail: "upi",
    maxLength: 55,
    // UPI/612345678901/ACME INDUSTRI/acme@icici/Payment for /
    render: (c) => {
      const withRemark = c.remark !== null;
      const base = `UPI/${c.rrn}/${clip(c.payer, withRemark ? 12 : 18)}/${clip(c.vpa, withRemark ? 13 : 18)}`;
      return appendTail(base, "/", c.remark, 55, 3, 12);
    },
    extractPayer: (s) => part(s, "/", 2),
  },
  {
    id: "utib-cheque",
    bank: "UTIB",
    bankName: "Axis Bank",
    rail: "cheque",
    maxLength: 50,
    // CHQ DEP/000123/ACME INDUSTRIES PRIVATE LIMITED
    render: (c) => `CHQ DEP/${c.chq}/${clip(c.payer, 35)}`,
    extractPayer: (s) => part(s, "/", 2),
  },

  /* ---------------------------- Kotak Mahindra Bank ------------------------ */
  {
    id: "kkbk-neft",
    bank: "KKBK",
    bankName: "Kotak Mahindra Bank",
    rail: "neft",
    maxLength: 60,
    // NEFT-ACME INDUSTRIES PVT LTD-INV 1043 105-ICICN52026061512345678
    render: (c) => `NEFT-${packNameRemark(c.payer, c.remark, "-", 32, 20, 12, 10)}-${c.utr}`,
    extractPayer: (s) => part(s, "-", 1),
  },
  {
    id: "kkbk-rtgs",
    bank: "KKBK",
    bankName: "Kotak Mahindra Bank",
    rail: "rtgs",
    maxLength: 65,
    // RTGS-ACME INDUSTRIES PRIVATE LIMITED-UTIBR52026061512345678
    render: (c) => `RTGS-${packNameRemark(c.payer, c.remark, "-", 37, 24, 14, 12)}-${c.utr}`,
    extractPayer: (s) => part(s, "-", 1),
  },
  {
    id: "kkbk-imps",
    bank: "KKBK",
    bankName: "Kotak Mahindra Bank",
    rail: "imps",
    maxLength: 55,
    // IMPS-612345678901-ACME INDUSTRIES PVT LTD-INV 1043 1051
    render: (c) => `IMPS-${c.rrn}-${packNameRemark(c.payer, c.remark, "-", 37, 20, 14, 10)}`,
    extractPayer: (s) => part(s, "-", 2),
  },
  {
    id: "kkbk-upi",
    bank: "KKBK",
    bankName: "Kotak Mahindra Bank",
    rail: "upi",
    maxLength: 60,
    // UPI-ACME INDUSTRIES PVT-acme@kmbl-612345678901-INV 1043
    render: (c) => {
      const withRemark = c.remark !== null;
      const head = `UPI-${clip(c.payer, withRemark ? 18 : 20)}-${clip(c.vpa, withRemark ? 16 : 18)}-${c.rrn}`;
      return appendTail(head, "-", c.remark, 60, 2, 10);
    },
    extractPayer: (s) => part(s, "-", 1),
  },
  {
    id: "kkbk-cheque",
    bank: "KKBK",
    bankName: "Kotak Mahindra Bank",
    rail: "cheque",
    maxLength: 55,
    // CHQ DEP-000123-ACME INDUSTRIES PRIVATE LIMITED
    render: (c) => `CHQ DEP-${c.chq}-${clip(c.payer, 40)}`,
    extractPayer: (s) => part(s, "-", 2),
  },

  /* ----------------------------- Bank of Baroda --------------------------- */
  {
    id: "barb-neft",
    bank: "BARB",
    bankName: "Bank of Baroda",
    rail: "neft",
    maxLength: 65,
    // NEFT/ICIC0000104/ICICN52026061512345678/ACME INDUSTRIES/INV 1043
    render: (c) => `NEFT/${c.ifsc}/${c.utr}/${packNameRemark(c.payer, c.remark, "/", 25, 20, 10, 10)}`,
    extractPayer: (s) => part(s, "/", 3),
  },
  {
    id: "barb-rtgs",
    bank: "BARB",
    bankName: "Bank of Baroda",
    rail: "rtgs",
    maxLength: 70,
    // RTGS/UTIB0000123/UTIBR52026061512345678/ACME INDUSTRIES PVT/INV 1043
    render: (c) => `RTGS/${c.ifsc}/${c.utr}/${packNameRemark(c.payer, c.remark, "/", 30, 24, 12, 12)}`,
    extractPayer: (s) => part(s, "/", 3),
  },
  {
    id: "barb-imps",
    bank: "BARB",
    bankName: "Bank of Baroda",
    rail: "imps",
    maxLength: 55,
    // IMPS/612345678901/ACME INDUSTRIES PVT LTD/INV 1043 105
    render: (c) => `IMPS/${c.rrn}/${packNameRemark(c.payer, c.remark, "/", 37, 22, 14, 12)}`,
    extractPayer: (s) => part(s, "/", 2),
  },
  {
    id: "barb-upi",
    bank: "BARB",
    bankName: "Bank of Baroda",
    rail: "upi",
    maxLength: 55,
    // UPI/acme@barodampay/612345678901/ACME INDUSTRIES PVT/INV 1043
    render: (c) => {
      const head = `UPI/${clip(c.vpa, 18)}/${c.rrn}/`;
      return head + packNameRemark(c.payer, c.remark, "/", 55 - head.length, 20, 12, 10);
    },
    extractPayer: (s) => part(s, "/", 3),
  },
  {
    id: "barb-cheque",
    bank: "BARB",
    bankName: "Bank of Baroda",
    rail: "cheque",
    maxLength: 55,
    // CHQ DEP 000123 ACME INDUSTRIES PRIVATE LIMITED
    render: (c) => `CHQ DEP ${c.chq} ${clip(c.payer, 40)}`,
    extractPayer: afterChqDepSpace,
  },

  /* -------------------------- Punjab National Bank ------------------------- */
  {
    id: "punb-neft",
    bank: "PUNB",
    bankName: "Punjab National Bank",
    rail: "neft",
    maxLength: 65,
    // NEFT-ICIC0000104-ICICN52026061512345678-ACME INDUSTRIES/INV 1043
    render: (c) => `NEFT-${c.ifsc}-${c.utr}-${packNameRemark(c.payer, c.remark, "/", 25, 20, 10, 10)}`,
    extractPayer: (s) => before(part(s, "-", 3), "/"),
  },
  {
    id: "punb-rtgs",
    bank: "PUNB",
    bankName: "Punjab National Bank",
    rail: "rtgs",
    maxLength: 65,
    // RTGS-UTIB0000123-UTIBR52026061512345678-ACME INDUSTRIES/INV 1043
    render: (c) => `RTGS-${c.ifsc}-${c.utr}-${packNameRemark(c.payer, c.remark, "/", 25, 20, 10, 10)}`,
    extractPayer: (s) => before(part(s, "-", 3), "/"),
  },
  {
    id: "punb-imps",
    bank: "PUNB",
    bankName: "Punjab National Bank",
    rail: "imps",
    maxLength: 60,
    // IMPS/ICIC0000104/612345678901/ACME INDUSTRIES PVT/INV 1043 105
    render: (c) => `IMPS/${c.ifsc}/${c.rrn}/${packNameRemark(c.payer, c.remark, "/", 30, 22, 12, 10)}`,
    extractPayer: (s) => part(s, "/", 3),
  },
  {
    id: "punb-upi",
    bank: "PUNB",
    bankName: "Punjab National Bank",
    rail: "upi",
    maxLength: 55,
    // UPI-612345678901-ACME INDUST-acme@okpnb-INV 1043 10
    render: (c) => {
      const withRemark = c.remark !== null;
      const head = `UPI-${c.rrn}-${clip(c.payer, withRemark ? 12 : 16)}-${clip(c.vpa, withRemark ? 14 : 18)}`;
      return appendTail(head, "-", c.remark, 55, 2, 10);
    },
    extractPayer: (s) => part(s, "-", 2),
  },
  {
    id: "punb-cheque",
    bank: "PUNB",
    bankName: "Punjab National Bank",
    rail: "cheque",
    maxLength: 55,
    // CLG/ACME INDUSTRIES PRIVATE LIMITED/000123/ICIC
    render: (c) => `CLG/${clip(c.payer, 39)}/${c.chq}/${c.bankCode}`,
    extractPayer: (s) => part(s, "/", 1),
  },
];

const toMeta = (f: FormatDef): BankFormat => ({
  id: f.id,
  bank: f.bank,
  bankName: f.bankName,
  rail: f.rail,
  maxLength: f.maxLength,
});

/** Every bank format this generator can print, with the layout's field width. */
export const FORMATS: readonly BankFormat[] = FORMAT_DEFS.map(toMeta);

const FORMATS_BY_RAIL: Record<NarrationRail, readonly FormatDef[]> = {
  neft: FORMAT_DEFS.filter((f) => f.rail === "neft"),
  rtgs: FORMAT_DEFS.filter((f) => f.rail === "rtgs"),
  imps: FORMAT_DEFS.filter((f) => f.rail === "imps"),
  upi: FORMAT_DEFS.filter((f) => f.rail === "upi"),
  cheque: FORMAT_DEFS.filter((f) => f.rail === "cheque"),
};

/* -------------------------------- references ------------------------------- */

const parseYmd = (date: string): { y: number; m: number; d: number } => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!m) {
    return { y: 2026, m: 1, d: 1 };
  }
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const da = Number(m[3]);
  if (!Number.isFinite(y) || mo < 1 || mo > 12 || da < 1 || da > 31) {
    return { y: 2026, m: 1, d: 1 };
  }
  return { y, m: mo, d: da };
};

const dayOfYear = (y: number, m: number, d: number): number =>
  Math.floor((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86_400_000) + 1;

/**
 * UTR / RRN / cheque number in the right shape for the rail, deterministic given `rng`:
 *  - NEFT: 22-char UTR `<4-letter bank code>N5<YYYYMMDD><8 digits>` (e.g. HDFCN52026061512345678);
 *  - RTGS: same with `R` in place of `N` (e.g. UTIBR52026061512345678);
 *  - IMPS / UPI: 12-digit RRN `<last digit of year><3-digit day of year><8 digits>`
 *    (e.g. 6 + 169 + 45678901 for 18 Jun 2026);
 *  - cheque: 6 digits.
 */
export const referenceFor = (rail: Exclude<Rail, "razorpay">, date: string, rng: Rng): string => {
  const { y, m, d } = parseYmd(date);
  if (rail === "neft" || rail === "rtgs") {
    const bank = rng.pick(UTR_BANK_CODES);
    const kind = rail === "rtgs" ? "R" : "N";
    const ymd = `${y}${String(m).padStart(2, "0")}${String(d).padStart(2, "0")}`;
    const seq = String(rng.int(0, 99_999_999)).padStart(8, "0");
    return `${bank}${kind}5${ymd}${seq}`;
  }
  if (rail === "imps" || rail === "upi") {
    const doy = String(dayOfYear(y, m, d)).padStart(3, "0");
    const seq = String(rng.int(0, 99_999_999)).padStart(8, "0");
    return `${y % 10}${doy}${seq}`;
  }
  return String(rng.int(100_000, 999_999));
};

const matchGroup = (re: RegExp, s: string): string | null => {
  const m = re.exec(s);
  return m && m[1] ? m[1] : null;
};

const UTR_RE = /(?<![A-Z0-9])([A-Z]{4}[NR]5\d{6,16})(?![A-Z0-9])/;
const RRN_RE = /(?<![A-Z0-9])(\d{12})(?![A-Z0-9])/;
const CHQ_RE = /(?<![A-Z0-9])(\d{6})(?![A-Z0-9])/;

/**
 * Recover the payment reference (UTR / RRN / cheque number) from any narration this module
 * produces, whatever the bank format. A UTR clipped by a field limit is returned as the visible
 * prefix (at least 12 characters, e.g. "ICICN5202606"); returns null when no reference is present.
 */
export const extractReference = (narration: string): string | null => {
  const s = narration.toUpperCase();
  return matchGroup(UTR_RE, s) ?? matchGroup(RRN_RE, s) ?? matchGroup(CHQ_RE, s);
};

/* ------------------------------- entry points ------------------------------ */

const sanitiseRef = (raw: string): string => raw.toUpperCase().replace(/[^A-Z0-9]/g, "") || "000000";

/**
 * Render a bank narration and report which bank format produced it, plus the payer fragment
 * that actually survived truncation. Deterministic given `rng`.
 */
export const narrate = (n: NarrationInput, rng: Rng): NarrationResult => {
  const format = rng.pick(FORMATS_BY_RAIL[n.rail]);
  const ref = sanitiseRef(n.reference);
  const payerBank = resolvePayerBank(n.rail, ref, rng);
  const payer = manglePayer(n.payerName, rng);
  const remark = cleanRemark(n.remark, rng, n.rail === "upi" ? 0.35 : 0);
  const vpa = vpaFor(n.payerName, payerBank, rng);
  const ctx: Ctx = {
    payer,
    remark,
    vpa,
    ifsc: payerBank.ifsc,
    bankCode: payerBank.code,
    utr: ref,
    rrn: ref,
    chq: ref,
  };
  const narration = format.render(ctx);
  const payerFragment = format.extractPayer(narration) ?? "";
  return { narration, format: toMeta(format), payerFragment };
};

/** Bank narration exactly as the merchant's bank prints it, in a format picked by `rng`. */
export const narrationFor = (n: NarrationInput, rng: Rng): string => narrate(n, rng).narration;

/** Extract the payer fragment from a narration produced by `narrate` for the given format id. */
export const extractPayerFragment = (narration: string, formatId: string): string | null => {
  const def = FORMAT_DEFS.find((f) => f.id === formatId);
  return def ? def.extractPayer(narration) : null;
};
