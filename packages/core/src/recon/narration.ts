/**
 * Bank-narration parsing and conservative payer identification for the TDS reconciler.
 *
 * Written independently from general knowledge of Indian bank statement narrations (NEFT /
 * RTGS / IMPS / UPI / cheque lines printed by HDFC, ICICI, SBI, Axis, Kotak, Bank of Baroda,
 * PNB and similar banks). It deliberately has no imports so the reconciler never learns
 * anything from the synthetic-data generator.
 *
 * Precision comes before recall in `identifyPayer`: a payer is only named when the fragment
 * is token-prefix-compatible with exactly one customer, and even then only `strong` when
 * there is enough evidence (two matched tokens or at least ten normalised characters).
 */

export type NarrationRail = "neft" | "rtgs" | "imps" | "upi" | "cheque" | "razorpay";

export type ParsedNarration = {
  rail: NarrationRail | null;
  reference: string | null;
  payerFragment: string | null;
  invoiceRefs: string[];
  vpa: string | null;
};

export type Identity = {
  customerId: string | null;
  strength: "strong" | "weak" | "none" | "ambiguous";
  candidates: string[];
  reason: string;
};

export type CustomerName = {
  id: string;
  name: string;
  aliases: readonly string[];
};

/* -------------------------------- name helpers ------------------------------- */

/** Trailing corporate-status words dropped when normalising a name. */
const LEGAL_SUFFIX_WORDS: ReadonlySet<string> = new Set([
  "PRIVATE",
  "PVT",
  "PV",
  "LIMITED",
  "LTD",
  "LLP",
  "INDIA",
  "P",
  "L",
]);

/** Full suffix words that a fragment may carry after the name, including truncations (prefixes). */
const SUFFIX_RESIDUE_WORDS: readonly string[] = [
  "PRIVATE",
  "PVT",
  "PV",
  "LIMITED",
  "LTD",
  "LLP",
  "INDIA",
  "P",
  "L",
];

/** Uppercase, spell "&" as "AND", replace punctuation with spaces and split into tokens. */
const tokenise = (s: string): string[] =>
  s
    .toUpperCase()
    .replace(/&/g, " AND ")
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);

/**
 * Canonical form of a person/company name for comparison: uppercase, "&" spelled as "AND",
 * punctuation stripped, whitespace collapsed, and trailing legal suffixes (PRIVATE, PVT, PV,
 * LIMITED, LTD, LLP, P, L, INDIA) dropped.
 *
 * Examples:
 *   "R&D Systems (India) Pvt. Ltd." -> "R AND D SYSTEMS"
 *   "Acme Industries Private Limited" -> "ACME INDUSTRIES"
 *   "Western Ghats Realty LLP" -> "WESTERN GHATS REALTY"
 */
export const normaliseName = (s: string): string => {
  const tokens = tokenise(s);
  while (tokens.length > 1 && LEGAL_SUFFIX_WORDS.has(tokens[tokens.length - 1] as string)) {
    tokens.pop();
  }
  return tokens.join(" ");
};

/* ------------------------------ identity matching ---------------------------- */

type Evidence = {
  mode: "tokens" | "compact";
  tokens: number;
  chars: number;
};

type NameForm = {
  tokens: string[];
  compact: string;
  source: "name" | "alias";
};

const isSuffixResidueToken = (tok: string): boolean =>
  tok.length > 0 && SUFFIX_RESIDUE_WORDS.some((word) => word.startsWith(tok));

/**
 * Whether a compact remainder (e.g. "PVTLTD", "PRIVATELIMITED", "PV", "LT") can be split
 * entirely into legal-suffix words or their truncations.
 */
const isSuffixResidueString = (rem: string): boolean => {
  if (rem.length === 0) {
    return false;
  }
  const reachable = new Array<boolean>(rem.length + 1).fill(false);
  reachable[0] = true;
  for (let i = 0; i < rem.length; i++) {
    if (!reachable[i]) {
      continue;
    }
    for (const word of SUFFIX_RESIDUE_WORDS) {
      for (let len = 1; len <= word.length && i + len <= rem.length; len++) {
        if (rem.startsWith(word.slice(0, len), i)) {
          reachable[i + len] = true;
        }
      }
    }
  }
  return reachable[rem.length] === true;
};

/**
 * Space-separated comparison. Each fragment token must equal the name token at the same
 * position, except the last fragment token may be a truncated prefix of the name token.
 * If the fragment is longer than the name, every name token must match in full and the extra
 * tokens must be legal-suffix residue (full words or truncations).
 */
const matchTokenMode = (frag: readonly string[], name: readonly string[]): Evidence | null => {
  if (frag.length === 0 || name.length === 0) {
    return null;
  }
  if (frag.length <= name.length) {
    for (let i = 0; i < frag.length - 1; i++) {
      if (frag[i] !== name[i]) {
        return null;
      }
    }
    const lastFrag = frag[frag.length - 1] as string;
    const lastUser = name[frag.length - 1] as string;
    if (!lastUser.startsWith(lastFrag)) {
      return null;
    }
    return {
      mode: "tokens",
      tokens: frag.length,
      chars: frag.reduce((sum, t) => sum + t.length, 0),
    };
  }
  for (let i = 0; i < name.length; i++) {
    if (frag[i] !== name[i]) {
      return null;
    }
  }
  for (let i = name.length; i < frag.length; i++) {
    if (!isSuffixResidueToken(frag[i] as string)) {
      return null;
    }
  }
  return {
    mode: "tokens",
    tokens: name.length,
    chars: name.reduce((sum, t) => sum + t.length, 0),
  };
};

/**
 * No-space comparison, for fragments whose spaces were stripped ("ACMEINDUSTRIES",
 * "SAHYADRIPOWER") or whose suffix was glued on. The fragment's compact form must be a
 * prefix of the compact name, or the compact name followed only by suffix residue.
 */
const matchCompactMode = (frag: readonly string[], name: readonly string[]): Evidence | null => {
  if (frag.length === 0 || name.length === 0) {
    return null;
  }
  const f = frag.join("");
  const n = name.join("");
  if (f.length === 0 || n.length === 0) {
    return null;
  }
  if (f.length <= n.length) {
    if (!n.startsWith(f)) {
      return null;
    }
    // Count name tokens fully covered by the matched prefix.
    let covered = 0;
    let pos = 0;
    for (const tok of name) {
      pos += tok.length;
      if (pos <= f.length) {
        covered += 1;
      }
    }
    return { mode: "compact", tokens: Math.max(1, covered), chars: f.length };
  }
  if (!f.startsWith(n)) {
    return null;
  }
  const remainder = f.slice(n.length);
  if (!isSuffixResidueString(remainder)) {
    return null;
  }
  return { mode: "compact", tokens: name.length, chars: n.length };
};

const isStrongEvidence = (ev: Evidence): boolean => ev.tokens >= 2 || ev.chars >= 10;

const evidenceRank = (ev: Evidence): number =>
  (isStrongEvidence(ev) ? 10_000 : 0) + ev.tokens * 100 + Math.min(ev.chars, 99);

/**
 * All comparable full-name forms of a customer: the normalised legal name plus every alias
 * that is itself a full-name variant (>= 2 normalised tokens). One-token aliases such as
 * "ORCHID" are never used, so they can neither identify a stranger nor make a match strong.
 * Each form is also added with "AND" tokens elided, because banks sometimes drop "&".
 */
const buildNameForms = (customer: CustomerName): NameForm[] => {
  const forms: NameForm[] = [];
  const seen = new Set<string>();
  const add = (raw: string, source: "name" | "alias"): void => {
    const norm = normaliseName(raw);
    if (!norm) {
      return;
    }
    const tokens = norm.split(" ");
    if (source === "alias" && tokens.length < 2) {
      return;
    }
    const variants: string[][] = [tokens];
    const elided = tokens.filter((t) => t !== "AND");
    if (elided.length > 0 && elided.length !== tokens.length) {
      variants.push(elided);
    }
    for (const variant of variants) {
      const key = variant.join(" ");
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      forms.push({ tokens: variant, compact: variant.join(""), source });
    }
  };
  add(customer.name, "name");
  for (const alias of customer.aliases) {
    add(alias, "alias");
  }
  return forms;
};

const nameFormCache = new Map<string, NameForm[]>();

/** Memoised name forms; the key includes the full name and all aliases so edits are seen. */
const nameFormsFor = (customer: CustomerName): NameForm[] => {
  const key = `${customer.name}\u0000${customer.aliases.join("\u0000")}`;
  const cached = nameFormCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const forms = buildNameForms(customer);
  if (nameFormCache.size >= 2000) {
    nameFormCache.clear();
  }
  nameFormCache.set(key, forms);
  return forms;
};

/**
 * Conservatively identify the payer of a bank credit from the payer fragment printed in the
 * narration.
 *
 * - "strong": compatible with exactly one customer and carries >= 2 tokens of evidence or
 *   >= 10 normalised characters.
 * - "weak": compatible with exactly one customer but with less evidence (e.g. "ORCHID").
 * - "ambiguous": compatible with two or more customers (customerId is null).
 * - "none": compatible with no customer.
 */
export const identifyPayer = (fragment: string | null, customers: readonly CustomerName[]): Identity => {
  if (fragment === null || fragment.trim() === "") {
    return { customerId: null, strength: "none", candidates: [], reason: "no payer fragment" };
  }
  const fragTokens = tokenise(fragment);
  if (fragTokens.length === 0) {
    return { customerId: null, strength: "none", candidates: [], reason: "payer fragment has no alphanumeric content" };
  }

  type Hit = { id: string; evidence: Evidence; source: "name" | "alias" };
  const hits: Hit[] = [];

  for (const customer of customers) {
    let best: Evidence | null = null;
    let bestSource: "name" | "alias" = "name";
    for (const form of nameFormsFor(customer)) {
      const attempts = [matchTokenMode(fragTokens, form.tokens), matchCompactMode(fragTokens, form.tokens)];
      for (const ev of attempts) {
        if (ev === null) {
          continue;
        }
        if (best === null || evidenceRank(ev) > evidenceRank(best) || (evidenceRank(ev) === evidenceRank(best) && bestSource === "alias" && form.source === "name")) {
          best = ev;
          bestSource = form.source;
        }
      }
    }
    if (best !== null) {
      hits.push({ id: customer.id, evidence: best, source: bestSource });
    }
  }

  if (hits.length === 0) {
    return {
      customerId: null,
      strength: "none",
      candidates: [],
      reason: `no customer name is token-prefix-compatible with "${fragment.trim().toUpperCase()}"`,
    };
  }
  if (hits.length > 1) {
    const ids = hits.map((h) => h.id);
    return {
      customerId: null,
      strength: "ambiguous",
      candidates: ids,
      reason: `compatible with ${ids.length} customers: ${ids.join(", ")}`,
    };
  }

  const hit = hits[0] as Hit;
  const ev = hit.evidence;
  const strong = isStrongEvidence(ev);
  const detail = `${ev.tokens} token${ev.tokens === 1 ? "" : "s"}, ${ev.chars} chars, ${ev.mode} mode, ${hit.source}`;
  return {
    customerId: hit.id,
    strength: strong ? "strong" : "weak",
    candidates: [hit.id],
    reason: strong
      ? `unique ${hit.source} match (${detail})`
      : `unique ${hit.source} prefix match with limited evidence (${detail})`,
  };
};

/* ------------------------------- narration parsing --------------------------- */

const UTR_BODY = "(?<![A-Z0-9])[A-Z]{4}[NR]\\d{7,17}(?![A-Z0-9])";
const RRN_BODY = "(?<![A-Z0-9])\\d{12}(?![A-Z0-9])";
const CHQ_BODY = "(?<![A-Z0-9])\\d{6}(?![A-Z0-9])";
const IFSC_BODY = "(?<![A-Z0-9])[A-Z]{4}0[A-Z0-9]{6}(?![A-Z0-9])";
// No hyphens in either part: "-" is a field separator in bank narrations, so allowing it in
// a handle would swallow the next field ("acme@okpnb-INV 1043").
const VPA_BODY = "[A-Z0-9][A-Z0-9._]*@[A-Z][A-Z0-9]*(?:\\.[A-Z][A-Z0-9]*)*";

const UTR_RE = new RegExp(UTR_BODY);
const RRN_RE = new RegExp(RRN_BODY);
const CHQ_RE = new RegExp(CHQ_BODY);
const VPA_RE = new RegExp(VPA_BODY);

const UTR_RE_G = new RegExp(UTR_BODY, "g");
const RRN_RE_G = new RegExp(RRN_BODY, "g");
const CHQ_RE_G = new RegExp(CHQ_BODY, "g");
const IFSC_RE_G = new RegExp(IFSC_BODY, "g");
const VPA_RE_G = new RegExp(VPA_BODY, "g");

const firstGroup = (re: RegExp, s: string): string | null => {
  const m = re.exec(s);
  return m && m[0] ? m[0] : null;
};

const maskAll = (s: string, re: RegExp): string => s.replace(re, (m) => " ".repeat(m.length));

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const detectRail = (upper: string): NarrationRail | null => {
  const s = upper.trim();
  if (/\bRAZORPAY\b/.test(s)) {
    return "razorpay";
  }
  let m = /^BY\s+TRANSFER[\s\-/]+(NEFT|RTGS|IMPS|UPI)\b/.exec(s);
  if (m && m[1]) {
    return m[1].toLowerCase() as NarrationRail;
  }
  if (/^BY\s+CLEARING\b/.test(s)) {
    return "cheque";
  }
  if (/^(?:CHQ\b|CHEQUE\b|CLG\b)/.test(s)) {
    return "cheque";
  }
  m = /^(NEFT|RTGS|IMPS|UPI)\b/.exec(s);
  if (m && m[1]) {
    return m[1].toLowerCase() as NarrationRail;
  }
  // Fallbacks for less standard layouts that still name the rail.
  m = /\bBY\s+TRANSFER[\s\-/]+(NEFT|RTGS|IMPS|UPI)\b/.exec(s);
  if (m && m[1]) {
    return m[1].toLowerCase() as NarrationRail;
  }
  if (/\bRTGS\b/.test(s)) {
    return "rtgs";
  }
  if (/\bNEFT\b/.test(s)) {
    return "neft";
  }
  if (/\bIMPS\b/.test(s)) {
    return "imps";
  }
  if (/\bUPI\b/.test(s)) {
    return "upi";
  }
  if (/\b(?:CHQ|CLG|CLEARING|CHEQUE)\b/.test(s)) {
    return "cheque";
  }
  return null;
};

const extractReference = (upper: string, rail: NarrationRail | null): string | null => {
  const utr = firstGroup(UTR_RE, upper);
  if (utr) {
    return utr;
  }
  const rrn = firstGroup(RRN_RE, upper);
  if (rrn) {
    return rrn;
  }
  if (rail === "cheque") {
    const chq = firstGroup(CHQ_RE, upper);
    if (chq) {
      return chq;
    }
  }
  return null;
};

const extractVpa = (upper: string): string | null => {
  const vpa = firstGroup(VPA_RE, upper);
  return vpa ? vpa.toLowerCase() : null;
};

/* ---------------------------------- payer ----------------------------------- */

type Span = { start: number; end: number };

type PayerResult = { fragment: string | null; span: Span | null };

const HEADER_WORDS: ReadonlySet<string> = new Set([
  "NEFT",
  "RTGS",
  "IMPS",
  "UPI",
  "CR",
  "DR",
  "BY",
  "TRANSFER",
  "CLEARING",
  "CHQ",
  "DEP",
  "CLG",
  "P2A",
  "P2M",
  "CHEQUE",
]);

const isHeaderSegment = (t: string): boolean => {
  const words = t.split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every((w) => HEADER_WORDS.has(w));
};

const isMetaSegment = (t: string, reference: string | null): boolean => {
  if (isHeaderSegment(t)) {
    return true;
  }
  if (/^(?:CHQ|CLG|DEP)\s+\d{6}$/.test(t)) {
    return true;
  }
  if (/^[A-Z]{4}0[A-Z0-9]{6}$/.test(t)) {
    return true; // IFSC
  }
  if (/^[A-Z]{4}[NR]\d{7,17}$/.test(t)) {
    return true; // UTR
  }
  if (/^\d{12}$/.test(t) || /^\d{6}$/.test(t)) {
    return true; // RRN / cheque no.
  }
  if (/^[A-Z0-9][A-Z0-9._]*@[A-Z][A-Z0-9]*(?:\.[A-Z][A-Z0-9]*)*$/.test(t)) {
    return true; // VPA
  }
  if (reference !== null && t === reference) {
    return true;
  }
  return false;
};

/** Space-separated cheque lines: "CHQ DEP 000123 ACME INDUSTRIES PRIVATE LIMITED". */
const INLINE_CHEQUE_PAYER_RE = /^(?:CHQ\s*DEP|CHQ|CLG|CHEQUE)\s+\d{6}\s+(.+)$/;

/**
 * Extract the payer-name field from the narration. Banks put the payer after different
 * combinations of rail header, IFSC, UTR/RRN, VPA and bank code, separated by "-", "/" or
 * "*", so fields are classified rather than located at fixed positions. The first field that
 * is neither a header, a bank identifier, a reference nor a VPA is the payer.
 */
const extractPayer = (upper: string, reference: string | null, rail: NarrationRail | null): PayerResult => {
  if (rail === "razorpay") {
    return { fragment: null, span: null };
  }
  const segments: { text: string; start: number; end: number }[] = [];
  const segRe = /[^/\-*]+/g;
  let sm: RegExpExecArray | null;
  while ((sm = segRe.exec(upper)) !== null) {
    const raw = sm[0];
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const lead = raw.length - raw.trimStart().length;
    const start = sm.index + lead;
    segments.push({ text: trimmed, start, end: start + trimmed.length });
  }

  for (const seg of segments) {
    const inline = INLINE_CHEQUE_PAYER_RE.exec(seg.text);
    if (inline && inline[1]) {
      const rawPayer = inline[1];
      const payer = rawPayer.trim();
      if (payer.length > 0) {
        const lead = rawPayer.length - rawPayer.trimStart().length;
        const start = seg.start + (inline[0].length - rawPayer.length) + lead;
        return { fragment: payer, span: { start, end: start + payer.length } };
      }
    }
    if (isMetaSegment(seg.text, reference)) {
      continue;
    }
    return { fragment: seg.text, span: { start: seg.start, end: seg.end } };
  }
  return { fragment: null, span: null };
};

/* --------------------------------- invoice refs ------------------------------ */

type KnownIdParts = { prefix: string; year: string | null; serial: string };

const parseKnownInvoiceId = (id: string): KnownIdParts | null => {
  const up = id.trim().toUpperCase();
  let m = /^([A-Z]{2,8})[-_/ ]?(\d{4})[-_/ ]?(\d{1,8})$/.exec(up);
  if (m && m[1] && m[2] && m[3]) {
    return { prefix: m[1], year: m[2], serial: m[3] };
  }
  m = /^([A-Z]{2,8})[-_/ ]?(\d{1,8})$/.exec(up);
  if (m && m[1] && m[2]) {
    return { prefix: m[1], year: null, serial: m[2] };
  }
  return null;
};

type InvoiceIndex = {
  byPrefixYearSerial: Map<string, string>;
  byPrefixSerial: Map<string, string | null>;
  bySerial: Map<string, string | null>;
};

const invoiceIndexCache = new WeakMap<ReadonlySet<string>, { size: number; index: InvoiceIndex }>();

const buildInvoiceIndex = (known: ReadonlySet<string>): InvoiceIndex => {
  // The same set of known invoices is normally passed for every receipt of a world; cache the
  // derived lookup tables per set instance (invalidated if the set's size changes).
  const cached = invoiceIndexCache.get(known);
  if (cached !== undefined && cached.size === known.size) {
    return cached.index;
  }
  const byPrefixYearSerial = new Map<string, string>();
  const byPrefixSerial = new Map<string, string | null>();
  const bySerial = new Map<string, string | null>();
  const setUnique = (map: Map<string, string | null>, key: string, id: string): void => {
    if (!map.has(key)) {
      map.set(key, id);
    } else if (map.get(key) !== id) {
      map.set(key, null); // more than one invoice shares this key: do not guess
    }
  };
  for (const id of known) {
    const parts = parseKnownInvoiceId(id);
    if (parts === null) {
      continue;
    }
    if (parts.year !== null) {
      const key = `${parts.prefix}|${parts.year}|${parts.serial}`;
      if (!byPrefixYearSerial.has(key)) {
        byPrefixYearSerial.set(key, id);
      }
    }
    setUnique(byPrefixSerial, `${parts.prefix}|${parts.serial}`, id);
    setUnique(bySerial, parts.serial, id);
  }
  const index: InvoiceIndex = { byPrefixYearSerial, byPrefixSerial, bySerial };
  invoiceIndexCache.set(known, { size: known.size, index });
  return index;
};

/**
 * Blank out tokens whose digits must never be read as invoice numbers: UTRs, IFSCs, VPAs,
 * RRNs, calendar dates, cheque numbers and the extracted payment reference. Replacement keeps
 * the string length so match offsets still line up with the original narration.
 */
const maskNonInvoiceTokens = (upper: string, rail: NarrationRail | null, reference: string | null): string => {
  let s = upper;
  s = maskAll(s, UTR_RE_G);
  s = maskAll(s, IFSC_RE_G);
  s = maskAll(s, VPA_RE_G);
  s = maskAll(s, RRN_RE_G);
  // Calendar dates: 2026-06-15, 15-06-2026, 15/06/2026, 20260615.
  s = s.replace(/(?<![A-Z0-9])(?:19|20)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}(?![A-Z0-9])/g, (m) => " ".repeat(m.length));
  s = s.replace(/(?<![A-Z0-9])\d{1,2}[-/.]\d{1,2}[-/.](?:19|20)\d{2}(?![A-Z0-9])/g, (m) => " ".repeat(m.length));
  s = s.replace(/(?<![A-Z0-9])(?:19|20)\d{6}(?![A-Z0-9])/g, (m) => " ".repeat(m.length));
  if (rail === "cheque") {
    s = maskAll(s, CHQ_RE_G);
  }
  if (reference !== null && reference.length > 0) {
    const refRe = new RegExp(`(?<![A-Z0-9])${escapeRegExp(reference.toUpperCase())}(?![A-Z0-9])`, "g");
    s = s.replace(refRe, (m) => " ".repeat(m.length));
  }
  return s;
};

const INVOICE_MARKER_RE = /\bINV(?:OICE)?S?(?![A-Z])/;

/**
 * Find canonical invoice ids in the narration, restricted to `known`.
 *
 * Recognised printed forms (any case):
 *  - full id:        "INV-2026-1043", "INV 2026 1043" (the punctuation-stripped remark form)
 *  - prefix + tail:  "INV 1043", "INV-1043", "INV1043"
 *  - bare tail:      "1043", "1043,1051", "1043 1051" only inside a remark section (after the
 *                    payer) or when the narration carries an "INV" marker, and only as an exact
 *                    serial of a known invoice (never expanding a truncated token).
 */
const extractInvoiceRefs = (
  upper: string,
  masked: string,
  known: ReadonlySet<string>,
  payerSpan: Span | null,
): string[] => {
  if (known.size === 0) {
    return [];
  }
  const index = buildInvoiceIndex(known);
  type Hit = { id: string; index: number };
  const hits: Hit[] = [];
  const consumed: Span[] = [];
  const overlaps = (spans: readonly Span[], start: number, end: number): boolean =>
    spans.some((c) => start < c.end && end > c.start);

  // Full form with year: "INV-2026-1043", "INV 2026 1043", "INV20261043". The year must look
  // like a calendar year (19xx / 20xx) so "INV 1043 1051" is not misread as year 1043.
  const fullRe = /\b([A-Z]{2,8})[\s/.-]*((?:19|20)\d{2})[\s/.-]*(\d{1,8})\b/g;
  const fullSpans: Span[] = [];
  let m: RegExpExecArray | null;
  while ((m = fullRe.exec(masked)) !== null) {
    const prefix = m[1] as string;
    const year = m[2] as string;
    const serial = m[3] as string;
    const span = { start: m.index, end: m.index + m[0].length };
    fullSpans.push(span);
    const id = index.byPrefixYearSerial.get(`${prefix}|${year}|${serial}`);
    if (id !== undefined) {
      hits.push({ id, index: m.index });
      consumed.push(span);
    }
  }

  // Prefix + tail without year: "INV 1043", "INV-1043", "INV1043". Ignore any match that is
  // part of a full year-form expression (so the year token in "INV 2026 1010" is never read
  // as invoice serial 2026).
  const shortRe = /\b([A-Z]{2,8})[\s/.-]*(\d{1,8})\b/g;
  while ((m = shortRe.exec(masked)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (overlaps(fullSpans, start, end)) {
      continue;
    }
    const prefix = m[1] as string;
    const serial = m[2] as string;
    // A bare year in "PAYMENT INV 2026" (truncated before the serial) is not invoice serial 2026.
    if (/^(?:19|20)\d{2}$/.test(serial)) {
      continue;
    }
    const id = index.byPrefixSerial.get(`${prefix}|${serial}`);
    if (id !== undefined && id !== null) {
      hits.push({ id, index: start });
      consumed.push({ start, end });
    }
  }

  // Bare numeric tails.
  const hasInvoiceMarker = INVOICE_MARKER_RE.test(upper);
  const numRe = /(?<![A-Z0-9])(\d+)(?![A-Z0-9])/g;
  while ((m = numRe.exec(masked)) !== null) {
    const token = m[1] as string;
    if (!index.bySerial.has(token)) {
      continue;
    }
    if (/^(?:19|20)\d{2}$/.test(token)) {
      continue; // a standalone calendar year is never taken as an invoice tail
    }
    const start = m.index;
    const end = start + token.length;
    // Digits inside a year-form expression ("INV-2026-9999") or an already-resolved
    // prefix+tail expression ("INV 1043") belong to that expression, not to a bare tail.
    if (overlaps(fullSpans, start, end) || overlaps(consumed, start, end)) {
      continue;
    }
    if (payerSpan !== null && start >= payerSpan.start && end <= payerSpan.end) {
      continue; // digits inside the payer name are not invoice references
    }
    const inRemark = payerSpan !== null && start >= payerSpan.end;
    if (!hasInvoiceMarker && !inRemark) {
      continue;
    }
    const id = index.bySerial.get(token);
    if (id !== undefined && id !== null) {
      hits.push({ id, index: start });
    }
  }

  hits.sort((a, b) => a.index - b.index);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const hit of hits) {
    if (seen.has(hit.id)) {
      continue;
    }
    seen.add(hit.id);
    out.push(hit.id);
  }
  return out;
};

/* --------------------------------- public API -------------------------------- */

/**
 * Parse one bank statement narration. Never guesses: every returned invoice id is present in
 * `knownInvoiceIds`, and `null` is returned for anything the line does not clearly carry.
 */
export const parseNarration = (narration: string, knownInvoiceIds: ReadonlySet<string>): ParsedNarration => {
  const upper = narration.toUpperCase();
  if (upper.trim() === "") {
    return { rail: null, reference: null, payerFragment: null, invoiceRefs: [], vpa: null };
  }
  const rail = detectRail(upper);
  const reference = extractReference(upper, rail);
  const vpa = extractVpa(upper);
  const payer = extractPayer(upper, reference, rail);
  const masked = maskNonInvoiceTokens(upper, rail, reference);
  const invoiceRefs = extractInvoiceRefs(upper, masked, knownInvoiceIds, payer.span);
  return {
    rail,
    reference,
    payerFragment: payer.fragment,
    invoiceRefs,
    vpa,
  };
};
