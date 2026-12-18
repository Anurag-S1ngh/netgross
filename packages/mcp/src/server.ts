#!/usr/bin/env bun
/**
 * NetGross MCP server — stdio transport.
 *
 * Run directly (`bun packages/mcp/src/server.ts`) or via the `netgross-mcp` bin.
 * MCP speaks JSON-RPC over stdout, so this process NEVER writes logs to stdout;
 * fatal startup problems go to stderr only.
 *
 * Data source
 *   - `NETGROSS_DEMO_DATA` env var, if set: either a path to a demo-snapshot JSON file
 *     (resolved against the current working directory) or inline JSON starting with "{".
 *   - Otherwise `apps/web/src/data/demo.json`, resolved relative to this source file so the
 *     server works from any working directory.
 *
 * Money convention (shared by every tool)
 *   All monetary values are integer paise. Every money field is returned twice:
 *     - `<name>Paise`: integer paise, e.g. 9168600 (authoritative; use this for arithmetic)
 *     - `<name>Rupees`: Indian-grouped display string, e.g. "₹91,686.00" (for humans only)
 *   Tool inputs that take money also use integer paise (e.g. `min_recoverable_paise`).
 *
 * Privacy
 *   The bundled snapshot is synthetic and already masked. As defence in depth, every tool
 *   payload is passed through `maskPansDeep` (packages/core/src/mask.ts) before it leaves the
 *   server, so a full PAN can never appear in a response even if an override snapshot has one.
 *   The server is strictly read-only: `draft_followup` returns draft text for human review and
 *   never sends anything.
 */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { maskPansDeep } from "../../core/src/mask.ts";
import type {
  AuditEntry,
  DemoData,
  DemoDeductor,
  DemoDraft,
  DemoException,
  DemoInvoice,
  Owner,
} from "../../../apps/web/src/lib/types.ts";

const SERVER_NAME = "netgross";
const SERVER_VERSION = "0.1.0";

/** `packages/mcp/src/server.ts` -> `<repo>/apps/web/src/data/demo.json` */
const DEFAULT_DEMO_DATA_PATH = fileURLToPath(new URL("../../../apps/web/src/data/demo.json", import.meta.url));

/** Exact wording required whenever drafts are returned: nothing has been sent. */
const DRAFTS_NOTE = "Drafts only. Nothing has been sent; a human must approve and send.";

const OWNER_LABELS: Record<Owner, string> = {
  customer: "Customer",
  tax: "Tax & compliance",
  accounts_receivable: "Accounts receivable",
};

// ---------------------------------------------------------------------------
// Formatting and result helpers
// ---------------------------------------------------------------------------

/** Format integer paise as Indian-grouped rupees, e.g. 9168600 -> "₹91,686.00". Pure integer math. */
const formatRupees = (paise: number): string => {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(paise));
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  const digits = String(whole);
  if (digits.length <= 3) {
    return `${sign}₹${digits}.${frac}`;
  }
  const last3 = digits.slice(-3);
  let rest = digits.slice(0, -3);
  const groups: string[] = [];
  while (rest.length > 2) {
    groups.unshift(rest.slice(-2));
    rest = rest.slice(0, -2);
  }
  if (rest.length > 0) {
    groups.unshift(rest);
  }
  return `${sign}₹${groups.join(",")},${last3}.${frac}`;
};

type ToolResult = {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

/** Success result: pretty JSON text plus the same payload as `structuredContent`. */
const ok = (payload: Record<string, unknown>): ToolResult => {
  const safe = maskPansDeep(payload) as Record<string, unknown>;
  return {
    content: [{ type: "text", text: JSON.stringify(safe, null, 2) }],
    structuredContent: safe,
  };
};

/** Error result (`isError: true`): pretty JSON with a clear `error` message and optional context. */
const fail = (message: string, details: Record<string, unknown> = {}): ToolResult => {
  const safe = maskPansDeep({ error: message, ...details }) as Record<string, unknown>;
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(safe, null, 2) }],
  };
};

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

const sumBy = <T>(items: T[], pick: (item: T) => number): number => items.reduce((total, item) => total + pick(item), 0);

// ---------------------------------------------------------------------------
// Snapshot loading
// ---------------------------------------------------------------------------

const parseDemoData = (text: string, source: string): DemoData => {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`${source} is not valid JSON (${errorMessage(err)})`);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`${source} must contain a JSON object with invoices, exceptions, drafts and deductors`);
  }
  const candidate = raw as Partial<DemoData>;
  for (const key of ["invoices", "exceptions", "drafts", "deductors"] as const) {
    if (!Array.isArray(candidate[key])) {
      throw new Error(`${source} is missing required array "${key}"`);
    }
  }
  return raw as DemoData;
};

const loadDemoData = async (): Promise<DemoData> => {
  const override = process.env.NETGROSS_DEMO_DATA?.trim();
  if (override) {
    if (override.startsWith("{")) {
      return parseDemoData(override, "NETGROSS_DEMO_DATA (inline JSON)");
    }
    const path = resolve(override);
    return parseDemoData(await readFile(path, "utf8"), path);
  }
  return parseDemoData(await readFile(DEFAULT_DEMO_DATA_PATH, "utf8"), DEFAULT_DEMO_DATA_PATH);
};

// ---------------------------------------------------------------------------
// View builders (all money rendered as `<name>Paise` + `<name>Rupees`)
// ---------------------------------------------------------------------------

const exceptionView = (e: DemoException): Record<string, unknown> => ({
  id: e.id,
  type: e.type,
  typeLabel: e.typeLabel,
  owner: e.owner,
  ownerLabel: e.ownerLabel,
  invoiceId: e.invoiceId,
  receiptId: e.receiptId,
  amountPaise: e.amount,
  amountRupees: formatRupees(e.amount),
  why: e.why,
  recoverable: e.recoverable,
});

/** Audit entries deliberately exclude the raw `evidence` strings; id/actor/kind/summary/inputsHash only. */
const auditView = (a: AuditEntry): Record<string, unknown> => ({
  id: a.id,
  actor: a.actor,
  kind: a.kind,
  summary: a.summary,
  inputsHash: a.inputsHash,
});

/** Compact draft reference embedded in `explain_invoice`. */
const draftRefView = (d: DemoDraft): Record<string, unknown> => ({
  id: d.id,
  kind: d.kind,
  kindLabel: d.kindLabel,
  subject: d.subject,
  amountPaise: d.amount,
  amountRupees: formatRupees(d.amount),
});

/** Full draft returned by `draft_followup` for a human to review before sending. */
const draftFullView = (d: DemoDraft): Record<string, unknown> => ({
  id: d.id,
  kind: d.kind,
  kindLabel: d.kindLabel,
  customerId: d.customerId,
  customerName: d.customerName,
  to: d.to,
  subject: d.subject,
  amountPaise: d.amount,
  amountRupees: formatRupees(d.amount),
  body: d.body,
  relatedInvoiceIds: d.relatedInvoiceIds,
});

const deductorView = (d: DemoDeductor): Record<string, unknown> => ({
  id: d.id,
  name: d.name,
  tanMasked: d.tanMasked,
  invoices: d.invoices,
  billedPaise: d.billed,
  billedRupees: formatRupees(d.billed),
  tdsDeductedPaise: d.tdsDeducted,
  tdsDeductedRupees: formatRupees(d.tdsDeducted),
  tdsByLawPaise: d.tdsByLaw,
  tdsByLawRupees: formatRupees(d.tdsByLaw),
  tdsProvenPaise: d.tdsProven,
  tdsProvenRupees: formatRupees(d.tdsProven),
  recoverablePaise: d.recoverable,
  recoverableRupees: formatRupees(d.recoverable),
  exceptions: d.exceptions,
  reviewItems: d.reviewItems,
});

/** Count + paise totals shared by `list_exceptions` summary and its owner/type groups. */
const exceptionTotals = (items: DemoException[]): Record<string, unknown> => {
  const recoverable = items.filter((e) => e.recoverable);
  const total = sumBy(items, (e) => e.amount);
  const recoverableTotal = sumBy(recoverable, (e) => e.amount);
  return {
    count: items.length,
    totalPaise: total,
    totalRupees: formatRupees(total),
    recoverableCount: recoverable.length,
    recoverablePaise: recoverableTotal,
    recoverableRupees: formatRupees(recoverableTotal),
  };
};

// ---------------------------------------------------------------------------
// Server factory
// ---------------------------------------------------------------------------

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const draftKey = (id: string): string => id.trim().toUpperCase();
const deductorKey = (id: string): string => id.trim().toUpperCase();

const buildServer = (data: DemoData): McpServer => {
  const invoices = Array.isArray(data.invoices) ? data.invoices : [];
  const exceptions = Array.isArray(data.exceptions) ? data.exceptions : [];
  const drafts = Array.isArray(data.drafts) ? data.drafts : [];
  const deductors = Array.isArray(data.deductors) ? data.deductors : [];

  const invoiceKey = (id: string): string => id.trim().toUpperCase();
  const invoicesById = new Map(invoices.map((inv) => [invoiceKey(inv.id), inv]));
  const exceptionsById = new Map(exceptions.map((ex) => [invoiceKey(ex.id), ex]));
  const draftsById = new Map(drafts.map((d) => [invoiceKey(d.id), d]));
  const deductorsById = new Map(deductors.map((d) => [invoiceKey(d.id), d]));

  const availableTypes = [...new Set(exceptions.map((e) => e.type))].sort();
  const asOf = typeof data.asOf === "string" && data.asOf ? data.asOf : "unknown date";

  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      capabilities: { tools: {} },
      instructions: [
        `Read-only reconciliation tools over the NetGross demo snapshot (as of ${asOf}; ${invoices.length} invoices, ${exceptions.length} exceptions, ${drafts.length} drafts, ${deductors.length} deductors).`,
        "All monetary values are integer paise: every money field comes as `<name>Paise` (authoritative integer) and `<name>Rupees` (formatted display string such as \"₹91,686.00\").",
        "Identifiers are masked in the snapshot. Drafts are returned for review only; nothing is ever sent by this server.",
      ].join(" "),
    },
  );

  // ---- explain_invoice -----------------------------------------------------
  server.registerTool(
    "explain_invoice",
    {
      title: "Explain invoice",
      description:
        "Explain one invoice end to end from the NetGross demo snapshot. Returns id, customer {id, name}, date, status, description, nature, the money breakdown in integer paise (grossPaise, cashPaise, tdsProvenPaise, openPaise with matching *Rupees strings), the reconciliation `equation` (\"gross <paise> = cash <paise> + tdsProven <paise> + open <paise>\"), TDS position (lawTdsPaise, deductedPaise, deductedFrom, statement, act), linked `exceptions` (id, type, typeLabel, owner, ownerLabel, amountPaise, amountRupees, why, recoverable), linked `drafts` (id, kind, kindLabel, subject, amountPaise, amountRupees) and the `auditTrail` entries (id, actor, kind, summary, inputsHash). Unknown invoice ids return isError: true; no data is invented.",
      annotations: READ_ONLY,
      inputSchema: {
        invoice_id: z
          .string()
          .trim()
          .min(1)
          .describe('Invoice id from the snapshot, e.g. "INV-2026-1008".'),
      },
    },
    async (args) => {
      const rawId = String(args.invoice_id ?? "").trim();
      const invoice = invoicesById.get(invoiceKey(rawId));
      if (!invoice) {
        const first = invoices[0]?.id;
        const last = invoices[invoices.length - 1]?.id;
        const span = first && last ? `, ids ${first} … ${last}` : "";
        return fail(
          `Invoice "${rawId}" was not found in the NetGross snapshot (${invoices.length} invoices${span}). No figures are invented for unknown invoices.`,
          {
            code: "INVOICE_NOT_FOUND",
            invoiceId: rawId,
            invoiceCount: invoices.length,
            exampleInvoiceIds: invoices.slice(0, 3).map((inv) => inv.id),
          },
        );
      }

      const linkedExceptions = (invoice.exceptionIds ?? [])
        .map((id) => exceptionsById.get(invoiceKey(id)))
        .filter((e): e is DemoException => Boolean(e));
      const linkedDrafts = (invoice.draftIds ?? [])
        .map((id) => draftsById.get(invoiceKey(id)))
        .filter((d): d is DemoDraft => Boolean(d));
      const auditTrail = (invoice.audit ?? []).map(auditView);

      return ok({
        id: invoice.id,
        customer: { id: invoice.customerId, name: invoice.customerName },
        date: invoice.date,
        status: invoice.status,
        description: invoice.description,
        nature: invoice.nature,
        grossPaise: invoice.gross,
        grossRupees: formatRupees(invoice.gross),
        cashPaise: invoice.cash,
        cashRupees: formatRupees(invoice.cash),
        tdsProvenPaise: invoice.tdsProven,
        tdsProvenRupees: formatRupees(invoice.tdsProven),
        openPaise: invoice.open,
        openRupees: formatRupees(invoice.open),
        equation: `gross ${invoice.gross} = cash ${invoice.cash} + tdsProven ${invoice.tdsProven} + open ${invoice.open}`,
        equationRupees: `gross ${formatRupees(invoice.gross)} = cash ${formatRupees(invoice.cash)} + tdsProven ${formatRupees(invoice.tdsProven)} + open ${formatRupees(invoice.open)}`,
        lawTdsPaise: invoice.lawTds,
        lawTdsRupees: formatRupees(invoice.lawTds),
        act: invoice.act,
        deductedPaise: invoice.deducted,
        deductedRupees: invoice.deducted === null ? null : formatRupees(invoice.deducted),
        deductedFrom: invoice.deductedFrom,
        statement: invoice.statement,
        exceptions: linkedExceptions.map(exceptionView),
        drafts: linkedDrafts.map(draftRefView),
        auditTrail,
      });
    },
  );

  // ---- list_exceptions -----------------------------------------------------
  server.registerTool(
    "list_exceptions",
    {
      title: "List exceptions",
      description: `List and summarise reconciliation exceptions from the NetGross demo snapshot. Optional filters (combined with AND): owner ("customer" | "tax" | "accounts_receivable"), type (snake_case type, e.g. "deducted_not_deposited", "tds_short_deducted", "credit_wrong_pan"; available types: ${availableTypes.join(", ")}), recoverable_only (boolean). Returns summary {count, totalPaise, totalRupees, recoverableCount, recoverablePaise, recoverableRupees}, groups byOwner and byType (each with the same count/paise totals over the filtered set), and the filtered exceptions list (id, type, typeLabel, owner, ownerLabel, invoiceId, receiptId, amountPaise, amountRupees, why, recoverable). The list is sorted recoverable items first, then amount descending. An empty result is not an error; it carries a "note" explaining why.`,
      annotations: READ_ONLY,
      inputSchema: {
        owner: z
          .enum(["customer", "tax", "accounts_receivable"])
          .optional()
          .describe("Only exceptions owned by this team."),
        type: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe('Only exceptions of this type, e.g. "deducted_not_deposited".'),
        recoverable_only: z
          .boolean()
          .optional()
          .describe("When true, return only recoverable exceptions."),
      },
    },
    async (args) => {
      const owner = args.owner;
      const type = args.type?.trim();
      const recoverableOnly = args.recoverable_only === true;

      const filtered = exceptions.filter(
        (e) =>
          (!owner || e.owner === owner) &&
          (!type || e.type === type) &&
          (!recoverableOnly || e.recoverable),
      );

      // Recoverable first, then amount descending; id breaks ties deterministically.
      const sorted = [...filtered].sort(
        (a, b) => Number(b.recoverable) - Number(a.recoverable) || b.amount - a.amount || a.id.localeCompare(b.id),
      );

      const groupSort = (a: Record<string, unknown>, b: Record<string, unknown>): number =>
        (b.recoverablePaise as number) - (a.recoverablePaise as number) ||
        (b.totalPaise as number) - (a.totalPaise as number);

      const ownerKeys = [...new Set(sorted.map((e) => e.owner))];
      const byOwner = ownerKeys
        .map((key) => {
          const items = sorted.filter((e) => e.owner === key);
          return {
            owner: key,
            ownerLabel: items[0]?.ownerLabel ?? OWNER_LABELS[key] ?? key,
            ...exceptionTotals(items),
          };
        })
        .sort(
          (a, b) =>
            groupSort(a, b) ||
            String(a.ownerLabel).localeCompare(String(b.ownerLabel)),
        );

      const typeKeys = [...new Set(sorted.map((e) => e.type))];
      const byType = typeKeys
        .map((key) => {
          const items = sorted.filter((e) => e.type === key);
          return {
            type: key,
            typeLabel: items[0]?.typeLabel ?? key,
            ...exceptionTotals(items),
          };
        })
        .sort((a, b) => groupSort(a, b) || a.type.localeCompare(b.type));

      const payload: Record<string, unknown> = {
        filters: { owner: owner ?? null, type: type ?? null, recoverableOnly },
        asOf,
        summary: exceptionTotals(sorted),
        byOwner,
        byType,
        exceptions: sorted.map(exceptionView),
      };

      if (sorted.length === 0) {
        const active = [
          owner ? `owner=${owner}` : null,
          type ? `type=${type}` : null,
          recoverableOnly ? "recoverable_only=true" : null,
        ].filter(Boolean);
        payload.note = `No exceptions match the filters (${active.length > 0 ? active.join(", ") : "none"}). Available types: ${availableTypes.join(", ")}.`;
      }

      return ok(payload);
    },
  );

  // ---- draft_followup ------------------------------------------------------
  const draftFollowupInput = z
    .object({
      invoice_id: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe('Find drafts whose relatedInvoiceIds include this invoice, e.g. "INV-2026-1008".'),
      draft_id: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe('Find one draft by exact id, e.g. "DR-008".'),
      customer_id: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe('Find drafts addressed to this customer/deductor id, e.g. "C24".'),
    })
    .refine((value) => Boolean(value.invoice_id || value.draft_id || value.customer_id), {
      message: "Provide at least one of draft_id, invoice_id or customer_id.",
    });

  server.registerTool(
    "draft_followup",
    {
      title: "Draft follow-up",
      description:
        "Look up follow-up draft messages prepared for human review. READ-ONLY: this tool never sends, queues or schedules anything. Pass at least one of draft_id (exact), invoice_id (matches relatedInvoiceIds) or customer_id (matches the draft's customerId); when several are given they are combined with AND. Returns filters, count, sent: false, note \"Drafts only. Nothing has been sent; a human must approve and send.\", and drafts with id, kind, kindLabel, customerId, customerName, to, subject, amountPaise, amountRupees, body and relatedInvoiceIds. If nothing matches, returns count 0, a helpful `message` and `availableDrafts` listing every draft id, kind, subject and customer so the caller can pick a valid one.",
      annotations: READ_ONLY,
      inputSchema: draftFollowupInput,
    },
    async (args) => {
      const draftId = args.draft_id ? args.draft_id.trim().toUpperCase() : undefined;
      const invoiceId = args.invoice_id ? args.invoice_id.trim().toUpperCase() : undefined;
      const customerId = args.customer_id ? args.customer_id.trim().toUpperCase() : undefined;

      const matched = drafts.filter((d) => {
        if (draftId && draftKey(d.id) !== draftId) return false;
        if (invoiceId && !(d.relatedInvoiceIds ?? []).some((id) => id.trim().toUpperCase() === invoiceId)) return false;
        if (customerId && (d.customerId ?? "").trim().toUpperCase() !== customerId) return false;
        return true;
      });

      const payload: Record<string, unknown> = {
        filters: { draftId: draftId ?? null, invoiceId: invoiceId ?? null, customerId: customerId ?? null },
        count: matched.length,
        sent: false,
        note: DRAFTS_NOTE,
        drafts: matched.map(draftFullView),
      };

      if (matched.length === 0) {
        const asked = [
          draftId ? `draft_id=${draftId}` : null,
          invoiceId ? `invoice_id=${invoiceId}` : null,
          customerId ? `customer_id=${customerId}` : null,
        ]
          .filter(Boolean)
          .join(", ");
        payload.message = `No drafts matched ${asked}. Nothing was sent. See availableDrafts for the ${drafts.length} draft(s) that exist (ids and subjects).`;
        payload.availableDrafts = drafts.map((d) => ({
          id: d.id,
          kind: d.kind,
          subject: d.subject,
          customerId: d.customerId,
          customerName: d.customerName,
        }));
      }

      return ok(payload);
    },
  );

  // ---- deductor_scorecard --------------------------------------------------
  server.registerTool(
    "deductor_scorecard",
    {
      title: "Deductor scorecard",
      description:
        'Per-deductor (customer) reconciliation scorecard from the NetGross demo snapshot. Optional filters: customer_id (deductor id such as "C24") and min_recoverable_paise (integer paise; keep deductors whose recoverablePaise is at least this). Returns filters, asOf, count, deductors sorted by recoverable descending (id, name, tanMasked, invoices, billedPaise/Rupees, tdsDeductedPaise/Rupees, tdsByLawPaise/Rupees, tdsProvenPaise/Rupees, recoverablePaise/Rupees, exceptions, reviewItems) and totals summed over the returned deductors (deductors, invoices, billed/tax amounts in paise + rupees, exceptions, reviewItems). An unknown customer_id returns isError: true with the list of valid deductor ids. An empty filtered result is not an error and includes a "note".',
      annotations: READ_ONLY,
      inputSchema: {
        customer_id: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe('Deductor/customer id, e.g. "C24".'),
        min_recoverable_paise: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Minimum recoverablePaise (integer paise) a deductor must have to be included."),
      },
    },
    async (args) => {
      const customerId = args.customer_id ? args.customer_id.trim().toUpperCase() : undefined;
      const minRecoverable = args.min_recoverable_paise;

      if (customerId && !deductorsById.has(deductorKey(customerId))) {
        return fail(
          `Unknown customer_id "${args.customer_id}": no deductor with that id exists in the NetGross snapshot.`,
          {
            code: "DEDUCTOR_NOT_FOUND",
            customerId,
            availableDeductorIds: deductors.map((d) => d.id),
          },
        );
      }

      const filtered = deductors.filter(
        (d) =>
          (!customerId || deductorKey(d.id) === customerId) &&
          (minRecoverable === undefined || d.recoverable >= minRecoverable),
      );

      const sorted = [...filtered].sort(
        (a, b) => b.recoverable - a.recoverable || a.id.localeCompare(b.id),
      );

      const billed = sumBy(sorted, (d) => d.billed);
      const tdsDeducted = sumBy(sorted, (d) => d.tdsDeducted);
      const tdsByLaw = sumBy(sorted, (d) => d.tdsByLaw);
      const tdsProven = sumBy(sorted, (d) => d.tdsProven);
      const recoverable = sumBy(sorted, (d) => d.recoverable);

      const payload: Record<string, unknown> = {
        filters: { customerId: customerId ?? null, minRecoverablePaise: minRecoverable ?? null },
        asOf,
        count: sorted.length,
        totals: {
          deductors: sorted.length,
          invoices: sumBy(sorted, (d) => d.invoices),
          billedPaise: billed,
          billedRupees: formatRupees(billed),
          tdsDeductedPaise: tdsDeducted,
          tdsDeductedRupees: formatRupees(tdsDeducted),
          tdsByLawPaise: tdsByLaw,
          tdsByLawRupees: formatRupees(tdsByLaw),
          tdsProvenPaise: tdsProven,
          tdsProvenRupees: formatRupees(tdsProven),
          recoverablePaise: recoverable,
          recoverableRupees: formatRupees(recoverable),
          exceptions: sumBy(sorted, (d) => d.exceptions),
          reviewItems: sumBy(sorted, (d) => d.reviewItems),
        },
        deductors: sorted.map(deductorView),
      };

      if (sorted.length === 0) {
        const active = [
          customerId ? `customer_id=${customerId}` : null,
          minRecoverable !== undefined ? `min_recoverable_paise=${minRecoverable}` : null,
        ].filter(Boolean);
        payload.note = `No deductors match the filters (${active.join(", ")}). Lower min_recoverable_paise or omit filters to see all ${deductors.length} deductors.`;
      }

      return ok(payload);
    },
  );

  return server;
};

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

const loaded = await loadDemoData().catch((err: unknown) => {
  // stderr only: stdout is reserved for the MCP protocol.
  console.error(`[netgross-mcp] failed to load demo data: ${errorMessage(err)}`);
  return null;
});

if (!loaded) {
  process.exit(1);
}

const server = buildServer(loaded);
const transport = new StdioServerTransport();

let shuttingDown = false;
const shutdown = async (): Promise<void> => {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    await server.close();
  } catch {
    // Best effort on exit; never write to stdout.
  }
  process.exit(0);
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

await server.connect(transport);
