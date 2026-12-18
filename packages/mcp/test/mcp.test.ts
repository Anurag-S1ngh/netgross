/**
 * End-to-end tests for the NetGross MCP stdio server.
 *
 * Every test goes through the real MCP protocol: `Client` + `StdioClientTransport` spawn
 * `bun packages/mcp/src/server.ts` and talk JSON-RPC over stdio. Nothing imports the server
 * module directly, so tool registration, zod validation, result shaping and transport
 * shutdown are all exercised the way an MCP host would use them.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { DemoData } from "../../../apps/web/src/lib/types.ts";

const PAN_PATTERN = "[A-Z]{5}[0-9]{4}[A-Z]";
const PAN_RE = new RegExp(PAN_PATTERN);
const PAN_RE_GLOBAL = new RegExp(PAN_PATTERN, "g");
const NOT_SENT_NOTE = "Drafts only. Nothing has been sent; a human must approve and send.";

const SERVER_ENTRY = resolve(import.meta.dir, "../src/server.ts");
const DEMO_DATA_PATH = resolve(import.meta.dir, "../../../apps/web/src/data/demo.json");

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests read dynamic JSON payloads
type Json = any;

type ToolResponse = { isError?: boolean; content?: unknown; structuredContent?: unknown };

const extractText = (raw: ToolResponse): string => {
  const content = Array.isArray(raw.content) ? (raw.content as Array<{ type?: string; text?: string }>) : [];
  return content
    .filter((part) => part && part.type === "text" && typeof part.text === "string")
    .map((part) => part.text as string)
    .join("\n");
};

const collectStrings = (value: unknown, out: string[] = []): string[] => {
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value as Record<string, unknown>)) collectStrings(item, out);
  }
  return out;
};

const connect = async (extraEnv: Record<string, string> = {}) => {
  const transport = new StdioClientTransport({
    command: process.execPath, // the bun binary running the tests
    args: [SERVER_ENTRY],
    env: { ...getDefaultEnvironment(), ...extraEnv },
    stderr: "pipe",
  });
  const client = new Client({ name: "netgross-mcp-test", version: "0.1.0" });
  await client.connect(transport);
  return { client, transport };
};

const closeQuietly = async (client: Client | undefined, transport: StdioClientTransport | undefined) => {
  try {
    await client?.close();
  } catch {
    // already closed (e.g. server exited on its own)
  }
  try {
    await transport?.close();
  } catch {
    // already closed
  }
};

describe("NetGross MCP stdio server", () => {
  let demo: DemoData;
  let client: Client;
  let transport: StdioClientTransport;

  /** Every tool response text, scanned for full PANs at the end of the run. */
  const responseTexts: string[] = [];
  /** Every structuredContent payload, also scanned for full PANs. */
  const structuredPayloads: unknown[] = [];

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const raw = (await client.callTool({ name, arguments: args })) as ToolResponse;
    const text = extractText(raw);
    responseTexts.push(text);
    if (raw.structuredContent !== undefined) structuredPayloads.push(raw.structuredContent);
    let json: Json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { raw, text, json };
  };

  beforeAll(async () => {
    demo = JSON.parse(await readFile(DEMO_DATA_PATH, "utf8")) as DemoData;
    const conn = await connect();
    client = conn.client;
    transport = conn.transport;
  });

  afterAll(async () => {
    await closeQuietly(client, transport);
  });

  test("lists exactly the four NetGross tools with server identity and schemas", async () => {
    const listed = await client.listTools();
    responseTexts.push(JSON.stringify(listed));

    expect(listed.tools.map((tool) => tool.name).sort()).toEqual([
      "deductor_scorecard",
      "draft_followup",
      "explain_invoice",
      "list_exceptions",
    ]);
    for (const tool of listed.tools) {
      expect(tool.description?.length ?? 0).toBeGreaterThan(80);
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.annotations?.readOnlyHint).toBe(true);
    }

    const info = client.getServerVersion();
    expect(info?.name).toBe("netgross");
    expect(info?.version).toBe("0.1.0");
  });

  test("explain_invoice explains a known invoice end to end (equation, TDS, exceptions, drafts, audit)", async () => {
    const { raw, json } = await call("explain_invoice", { invoice_id: "INV-2026-1008" });
    const source = demo.invoices.find((invoice) => invoice.id === "INV-2026-1008")!;

    expect(raw.isError).toBeFalsy();
    expect(raw.structuredContent).toEqual(json);

    expect(json.id).toBe("INV-2026-1008");
    expect(json.customer).toEqual({ id: "C18", name: "Doon Instruments Private Limited" });
    expect(json.date).toBe("2026-01-04");
    expect(json.status).toBe("settled");
    expect(json.description).toBe("ML model deployment support");

    // Money: integer paise plus formatted rupees, equation closes.
    expect(json.grossPaise).toBe(9168600);
    expect(json.cashPaise).toBe(9013200);
    expect(json.tdsProvenPaise).toBe(155400);
    expect(json.openPaise).toBe(0);
    expect(json.grossRupees).toBe("₹91,686.00");
    expect(json.cashRupees).toBe("₹90,132.00");
    expect(json.tdsProvenRupees).toBe("₹1,554.00");
    expect(json.openRupees).toBe("₹0.00");
    expect(json.equation).toBe("gross 9168600 = cash 9013200 + tdsProven 155400 + open 0");
    expect(json.grossPaise).toBe(json.cashPaise + json.tdsProvenPaise + json.openPaise);

    // TDS position matches the snapshot.
    expect(json.lawTdsPaise).toBe(source.lawTds);
    expect(json.deductedPaise).toBe(source.deducted);
    expect(json.deductedFrom).toBe("receipt");
    expect(json.statement).toBe("26AS");

    // Linked exception.
    expect(json.exceptions).toHaveLength(1);
    expect(json.exceptions[0]).toMatchObject({
      id: "EX-0014",
      type: "certificate_missing",
      typeLabel: "TDS certificate missing",
      owner: "customer",
      invoiceId: "INV-2026-1008",
      amountPaise: 155400,
      amountRupees: "₹1,554.00",
      recoverable: false,
    });
    expect(json.exceptions[0].why).toContain("no TDS certificate");

    // Linked draft reference.
    expect(json.drafts).toHaveLength(1);
    expect(json.drafts[0]).toMatchObject({
      id: "DR-008",
      kind: "certificate_request",
      subject: "TDS certificates (Form 131 / 16A) pending: 19 deduction(s)",
      amountPaise: 5015700,
      amountRupees: "₹50,157.00",
    });

    // Audit trail: exactly id, actor, kind, summary, inputsHash.
    expect(json.auditTrail).toHaveLength(source.audit.length);
    expect(json.auditTrail.map((entry: Json) => entry.id)).toEqual(source.audit.map((entry) => entry.id));
    expect(json.auditTrail.map((entry: Json) => entry.id)).toContain("D-00011");
    for (const entry of json.auditTrail) {
      expect(Object.keys(entry).sort()).toEqual(["actor", "id", "inputsHash", "kind", "summary"]);
      expect(typeof entry.summary).toBe("string");
      expect(entry.summary.length).toBeGreaterThan(0);
    }
  }, 20_000);

  test("explain_invoice closes the equation and links every exception/draft/audit for all 430 invoices", async () => {
    expect(demo.invoices).toHaveLength(430);
    for (const invoice of demo.invoices) {
      const { raw, json } = await call("explain_invoice", { invoice_id: invoice.id });
      expect(raw.isError).toBeFalsy();
      expect(json.id).toBe(invoice.id);
      expect(json.grossPaise).toBe(json.cashPaise + json.tdsProvenPaise + json.openPaise);
      expect(json.equation).toBe(
        `gross ${invoice.gross} = cash ${invoice.cash} + tdsProven ${invoice.tdsProven} + open ${invoice.open}`,
      );
      expect(json.exceptions.map((e: Json) => e.id)).toEqual(invoice.exceptionIds);
      expect(json.drafts.map((d: Json) => d.id)).toEqual(invoice.draftIds);
      expect(json.auditTrail.map((a: Json) => a.id)).toEqual(invoice.audit.map((a) => a.id));
    }
  }, 60_000);

  test("explain_invoice returns isError for an unknown invoice instead of inventing data", async () => {
    const { raw, text, json } = await call("explain_invoice", { invoice_id: "INV-2026-9999" });
    expect(raw.isError).toBe(true);
    expect(raw.structuredContent).toBeUndefined();
    expect(text).toContain("INV-2026-9999");
    expect(text).toContain("was not found");
    expect(json.error).toContain("not found");
    expect(json.code).toBe("INVOICE_NOT_FOUND");
    expect(json.invoiceCount).toBe(430);
  });

  test("list_exceptions filtered to deducted_not_deposited returns 19 exceptions totalling 12029500 paise", async () => {
    const { raw, json } = await call("list_exceptions", { type: "deducted_not_deposited" });
    expect(raw.isError).toBeFalsy();
    expect(json.filters).toEqual({ owner: null, type: "deducted_not_deposited", recoverableOnly: false });
    expect(json.summary).toEqual({
      count: 19,
      totalPaise: 12029500,
      totalRupees: "₹1,20,295.00",
      recoverableCount: 19,
      recoverablePaise: 12029500,
      recoverableRupees: "₹1,20,295.00",
    });
    expect(json.exceptions).toHaveLength(19);
    for (const item of json.exceptions) {
      expect(Object.keys(item).sort()).toEqual([
        "amountPaise",
        "amountRupees",
        "id",
        "invoiceId",
        "owner",
        "ownerLabel",
        "receiptId",
        "recoverable",
        "type",
        "typeLabel",
        "why",
      ]);
      expect(item.type).toBe("deducted_not_deposited");
      expect(item.recoverable).toBe(true);
      expect(item.invoiceId).toBeTruthy();
    }
    // Sorted recoverable first, then amount descending.
    for (let i = 1; i < json.exceptions.length; i++) {
      expect(json.exceptions[i - 1].amountPaise).toBeGreaterThanOrEqual(json.exceptions[i].amountPaise);
    }
    // Grouped-by-owner totals reconcile with the summary.
    expect(json.byOwner).toHaveLength(1);
    expect(json.byOwner[0]).toMatchObject({
      owner: "customer",
      ownerLabel: "Customer",
      count: 19,
      totalPaise: 12029500,
      recoverablePaise: 12029500,
    });
    expect(json.byType.map((group: Json) => group.type)).toEqual(["deducted_not_deposited"]);
  });

  test("list_exceptions recoverable_only sums to 51394100 paise across 48 exceptions", async () => {
    const { json } = await call("list_exceptions", { recoverable_only: true });
    expect(json.summary.count).toBe(48);
    expect(json.summary.totalPaise).toBe(51394100);
    expect(json.summary.totalRupees).toBe("₹5,13,941.00");
    expect(json.summary.recoverableCount).toBe(48);
    expect(json.summary.recoverablePaise).toBe(51394100);
    expect(json.summary.recoverablePaise).toBe(demo.summary.recoverable);
    expect(json.exceptions).toHaveLength(48);
    expect(json.exceptions.every((item: Json) => item.recoverable === true)).toBe(true);
    for (let i = 1; i < json.exceptions.length; i++) {
      expect(json.exceptions[i - 1].amountPaise).toBeGreaterThanOrEqual(json.exceptions[i].amountPaise);
    }
    expect(json.byType.map((group: Json) => group.type)).toEqual([
      "tds_short_deducted",
      "deducted_not_deposited",
      "credit_wrong_pan",
    ]);
    expect(json.byType.map((group: Json) => group.totalPaise)).toEqual([33510200, 12029500, 5854400]);
    expect(json.byType.reduce((sum: number, group: Json) => sum + group.recoverablePaise, 0)).toBe(51394100);
  });

  test("list_exceptions unfiltered returns all 129 exceptions sorted recoverable-first then amount desc", async () => {
    const { json } = await call("list_exceptions", {});
    const expectedTotal = demo.exceptions.reduce((sum, e) => sum + e.amount, 0);
    const expectedRecoverable = demo.exceptions.filter((e) => e.recoverable).reduce((sum, e) => sum + e.amount, 0);

    expect(json.summary.count).toBe(129);
    expect(json.exceptions).toHaveLength(129);
    expect(json.summary.totalPaise).toBe(expectedTotal);
    expect(json.summary.recoverablePaise).toBe(expectedRecoverable);
    expect(json.summary.recoverableCount).toBe(48);
    expect(json.note).toBeUndefined();

    for (let i = 1; i < json.exceptions.length; i++) {
      const prev = json.exceptions[i - 1];
      const cur = json.exceptions[i];
      expect(Number(prev.recoverable)).toBeGreaterThanOrEqual(Number(cur.recoverable));
      if (prev.recoverable === cur.recoverable) {
        expect(prev.amountPaise).toBeGreaterThanOrEqual(cur.amountPaise);
      }
    }
    expect(json.byOwner.reduce((sum: number, group: Json) => sum + group.count, 0)).toBe(129);
    expect(json.byOwner.reduce((sum: number, group: Json) => sum + group.totalPaise, 0)).toBe(expectedTotal);
    expect(json.byType.reduce((sum: number, group: Json) => sum + group.count, 0)).toBe(129);

    // Owner + unknown type combination: empty success with a helpful note.
    const empty = await call("list_exceptions", { owner: "tax", type: "no_such_type" });
    expect(empty.raw.isError).toBeFalsy();
    expect(empty.json.summary.count).toBe(0);
    expect(empty.json.summary.totalPaise).toBe(0);
    expect(empty.json.exceptions).toEqual([]);
    expect(empty.json.note).toContain("Available types:");
    expect(empty.json.note).toContain("deducted_not_deposited");
  });

  test("draft_followup returns the certificate request draft with the not-sent note (by draft, invoice and customer)", async () => {
    const byDraft = await call("draft_followup", { draft_id: "DR-008" });
    expect(byDraft.raw.isError).toBeFalsy();
    expect(byDraft.json.sent).toBe(false);
    expect(byDraft.json.note).toBe(NOT_SENT_NOTE);
    expect(byDraft.json.count).toBe(1);
    expect(byDraft.json.drafts).toHaveLength(1);

    const draft = byDraft.json.drafts[0];
    expect(draft.id).toBe("DR-008");
    expect(draft.kind).toBe("certificate_request");
    expect(draft.kindLabel).toBe("Certificate request");
    expect(draft.customerId).toBe("C18");
    expect(draft.customerName).toBe("Doon Instruments Private Limited");
    expect(draft.to).toBe("accounts@doon.co.in");
    expect(draft.subject).toBe("TDS certificates (Form 131 / 16A) pending: 19 deduction(s)");
    expect(draft.amountPaise).toBe(5015700);
    expect(draft.amountRupees).toBe("₹50,157.00");
    expect(draft.relatedInvoiceIds).toHaveLength(19);
    expect(draft.relatedInvoiceIds).toContain("INV-2026-1008");
    expect(draft.body).toContain("[DRAFT for review. Nothing has been sent.]");

    // Same draft found via its related invoice and via its customer id.
    const byInvoice = await call("draft_followup", { invoice_id: "INV-2026-1008" });
    expect(byInvoice.json.drafts.map((d: Json) => d.id)).toEqual(["DR-008"]);
    const byCustomer = await call("draft_followup", { customer_id: "C18" });
    expect(byCustomer.json.drafts.map((d: Json) => d.id)).toEqual(["DR-008"]);

    // A different customer resolves to their own draft.
    const tea = await call("draft_followup", { customer_id: "C24" });
    expect(tea.json.drafts.map((d: Json) => d.id)).toEqual(["DR-009"]);
    expect(tea.json.drafts[0].kind).toBe("short_deduction_note");
    expect(tea.json.note).toBe(NOT_SENT_NOTE);
    expect(tea.json.sent).toBe(false); // never claims delivery

    // The internal scorecard draft is reachable only by its id.
    const internal = await call("draft_followup", { draft_id: "DR-010" });
    expect(internal.json.drafts.map((d: Json) => d.id)).toEqual(["DR-010"]);
    expect(internal.json.drafts[0].to).toBeNull();
  });

  test("draft_followup with no match returns a helpful message and all available drafts, still not sent", async () => {
    const { raw, json } = await call("draft_followup", { draft_id: "DR-999" });
    expect(raw.isError).toBeFalsy();
    expect(json.count).toBe(0);
    expect(json.drafts).toEqual([]);
    expect(json.sent).toBe(false);
    expect(json.note).toBe(NOT_SENT_NOTE);
    expect(json.message).toContain("DR-999");
    expect(json.message).toContain("Nothing was sent");
    expect(json.availableDrafts).toHaveLength(10);
    expect(json.availableDrafts.map((d: Json) => d.id)).toEqual(demo.drafts.map((d) => d.id));
    for (const entry of json.availableDrafts) {
      expect(typeof entry.subject).toBe("string");
      expect(entry.subject.length).toBeGreaterThan(0);
    }

    // Unknown invoice/customer combos also yield zero matches, not invented drafts.
    const byInvoice = await call("draft_followup", { invoice_id: "INV-2026-9999" });
    expect(byInvoice.json.count).toBe(0);
    expect(byInvoice.json.availableDrafts).toHaveLength(10);
  });

  test("draft_followup refine validation rejects a call with none of draft_id, invoice_id or customer_id", async () => {
    // SDK 1.32 turns input-schema validation failures into `isError: true` tool results
    // (plain-text "Input validation error: ..." content) instead of rejecting the promise.
    const empty = (await client.callTool({ name: "draft_followup", arguments: {} })) as ToolResponse;
    expect(empty.isError).toBe(true);
    expect(extractText(empty)).toMatch(/Input validation error/i);
    expect(extractText(empty)).toMatch(/at least one/i);

    const blank = (await client.callTool({
      name: "draft_followup",
      arguments: { draft_id: "   " },
    })) as ToolResponse;
    expect(blank.isError).toBe(true);
    expect(extractText(blank)).toMatch(/Input validation error/i);

    const wrongType = (await client.callTool({
      name: "draft_followup",
      arguments: { draft_id: 123 },
    })) as ToolResponse;
    expect(wrongType.isError).toBe(true);
    expect(extractText(wrongType)).toMatch(/Input validation error/i);
  });

  test("deductor_scorecard returns 25 deductors sorted by recoverable desc with portfolio totals", async () => {
    const { raw, json } = await call("deductor_scorecard", {});
    expect(raw.isError).toBeFalsy();
    expect(json.count).toBe(25);
    expect(json.deductors).toHaveLength(25);
    expect(json.asOf).toBe(demo.asOf);

    for (let i = 1; i < json.deductors.length; i++) {
      expect(json.deductors[i - 1].recoverablePaise).toBeGreaterThanOrEqual(json.deductors[i].recoverablePaise);
    }
    expect(json.deductors[0]).toEqual({
      id: "C24",
      name: "Brahmaputra Tea Private Limited",
      tanMasked: "BL*******L",
      invoices: 22,
      billedPaise: 494275637,
      billedRupees: "₹49,42,756.37",
      tdsDeductedPaise: 8377500,
      tdsDeductedRupees: "₹83,775.00",
      tdsByLawPaise: 41887766,
      tdsByLawRupees: "₹4,18,877.66",
      tdsProvenPaise: 8377500,
      tdsProvenRupees: "₹83,775.00",
      recoverablePaise: 33510200,
      recoverableRupees: "₹3,35,102.00",
      exceptions: 22,
      reviewItems: 0,
    });
    for (const deductor of json.deductors) {
      expect(deductor.tanMasked).toMatch(/^[A-Z]{2}\*{7}[A-Z]$/);
    }

    const expectedTotals = {
      deductors: 25,
      invoices: 430,
      billedPaise: 9582437867,
      billedRupees: "₹9,58,24,378.67",
      tdsDeductedPaise: 292033108,
      tdsDeductedRupees: "₹29,20,331.08",
      tdsByLawPaise: 322163683,
      tdsByLawRupees: "₹32,21,636.83",
      tdsProvenPaise: 274149208,
      tdsProvenRupees: "₹27,41,492.08",
      recoverablePaise: 51394100,
      recoverableRupees: "₹5,13,941.00",
      exceptions: 88,
      reviewItems: 23,
    };
    expect(json.totals).toEqual(expectedTotals);
    // Cross-check the totals against the raw snapshot (not just hard-coded numbers).
    expect(json.totals.invoices).toBe(demo.deductors.reduce((sum, d) => sum + d.invoices, 0));
    expect(json.totals.billedPaise).toBe(demo.deductors.reduce((sum, d) => sum + d.billed, 0));
    expect(json.totals.tdsProvenPaise).toBe(demo.summary.tdsProven);
    expect(json.totals.recoverablePaise).toBe(demo.summary.recoverable);
    expect(json.totals.exceptions).toBe(demo.deductors.reduce((sum, d) => sum + d.exceptions, 0));
  });

  test("deductor_scorecard filters by customer_id and min_recoverable_paise and errors on unknown customer", async () => {
    const single = await call("deductor_scorecard", { customer_id: "C24" });
    expect(single.raw.isError).toBeFalsy();
    expect(single.json.count).toBe(1);
    expect(single.json.deductors.map((d: Json) => d.id)).toEqual(["C24"]);
    expect(single.json.totals.deductors).toBe(1);
    expect(single.json.totals.invoices).toBe(22);
    expect(single.json.totals.recoverablePaise).toBe(33510200);

    const two = await call("deductor_scorecard", { min_recoverable_paise: 6000000 });
    expect(two.json.deductors.map((d: Json) => d.id)).toEqual(["C24", "C04"]);
    expect(two.json.count).toBe(2);
    expect(two.json.totals.recoverablePaise).toBe(33510200 + 7877200);

    const five = await call("deductor_scorecard", { min_recoverable_paise: 1 });
    expect(five.json.count).toBe(5);
    expect(five.json.deductors.every((d: Json) => d.recoverablePaise > 0)).toBe(true);

    // Zero-recoverable deductor is still returned when explicitly asked for.
    const zero = await call("deductor_scorecard", { customer_id: "C18" });
    expect(zero.json.count).toBe(1);
    expect(zero.json.deductors[0].recoverablePaise).toBe(0);
    expect(zero.json.deductors[0].exceptions).toBe(19);

    // Threshold above everyone: empty success with a note, not an error.
    const none = await call("deductor_scorecard", { min_recoverable_paise: 99_999_999 });
    expect(none.raw.isError).toBeFalsy();
    expect(none.json.count).toBe(0);
    expect(none.json.deductors).toEqual([]);
    expect(none.json.totals.recoverablePaise).toBe(0);
    expect(none.json.totals.deductors).toBe(0);
    expect(none.json.note).toContain("No deductors match");

    const unknown = await call("deductor_scorecard", { customer_id: "C99" });
    expect(unknown.raw.isError).toBe(true);
    expect(unknown.raw.structuredContent).toBeUndefined();
    expect(unknown.text).toContain("Unknown customer_id");
    expect(unknown.text).toContain("C99");
    expect(unknown.json.code).toBe("DEDUCTOR_NOT_FOUND");
    expect(unknown.json.availableDeductorIds).toHaveLength(25);
  });

  test("NETGROSS_DEMO_DATA overrides the snapshot and raw PANs are masked in every output", async () => {
    const dir = await mkdtemp(join(tmpdir(), "netgross-mcp-"));
    const rawPan = "AAHCK4821M";
    const maskedPan = "AA******1M";
    const fixture = {
      generatedFrom: "test fixture",
      asOf: "2026-12-01",
      merchant: { name: "Test Merchant", panMasked: maskedPan, gstinMasked: "27******123F1Z5" },
      summary: {},
      invoices: [
        {
          id: "INV-TEST-1",
          customerId: "C01",
          customerName: "Test Customer",
          date: "2026-04-01",
          nature: "fees_technical",
          description: `Paid to PAN ${rawPan} for services`,
          taxable: 10000,
          gst: 1800,
          gross: 11800,
          gstShownSeparately: true,
          poNumber: null,
          status: "settled",
          cash: 11700,
          tdsProven: 100,
          open: 0,
          act: "Income-tax Act, 1961",
          lawTds: 100,
          deducted: 100,
          deductedFrom: "statement",
          statement: "26AS",
          rowIds: [],
          duplicateRowIds: [],
          exceptionIds: [],
          draftIds: ["DR-TEST"],
          receipts: [],
          audit: [
            {
              id: "D-TEST",
              actor: "rule",
              kind: "test",
              summary: `Matched PAN ${rawPan} in statement`,
              evidence: [`raw evidence ${rawPan}`],
              inputsHash: "deadbeef",
            },
          ],
        },
      ],
      exceptions: [],
      drafts: [
        {
          id: "DR-TEST",
          kind: "certificate_request",
          kindLabel: "Certificate request",
          customerId: "C01",
          customerName: "Test Customer",
          to: "test@example.com",
          subject: `Certificate for ${rawPan}`,
          body: `[DRAFT for review. Nothing has been sent.]\n\nPAN on file: ${rawPan}`,
          amount: 100,
          exceptionTypes: ["certificate_missing"],
          relatedInvoiceIds: ["INV-TEST-1"],
        },
      ],
      deductors: [],
      quarters: [],
      audit: [],
    };
    const fixturePath = join(dir, "override.json");
    await writeFile(fixturePath, JSON.stringify(fixture));

    const conn = await connect({ NETGROSS_DEMO_DATA: fixturePath });
    try {
      const explained = (await conn.client.callTool({
        name: "explain_invoice",
        arguments: { invoice_id: "INV-TEST-1" },
      })) as ToolResponse;
      const text = extractText(explained);
      const json = JSON.parse(text) as Json;

      expect(explained.isError).toBeFalsy();
      expect(text).not.toMatch(PAN_RE);
      expect(text).toContain(maskedPan);
      expect(json.description).toBe(`Paid to PAN ${maskedPan} for services`);
      expect(json.auditTrail[0].summary).toBe(`Matched PAN ${maskedPan} in statement`);
      expect(json.drafts[0].id).toBe("DR-TEST");
      for (const str of collectStrings(explained)) {
        expect(str).not.toMatch(PAN_RE);
      }

      const drafted = (await conn.client.callTool({
        name: "draft_followup",
        arguments: { draft_id: "DR-TEST" },
      })) as ToolResponse;
      const draftText = extractText(drafted);
      expect(draftText).not.toMatch(PAN_RE);
      expect(JSON.parse(draftText).drafts[0].body).toContain(maskedPan);

      const scored = (await conn.client.callTool({ name: "deductor_scorecard", arguments: {} })) as ToolResponse;
      expect(JSON.parse(extractText(scored)).count).toBe(0);
      expect(JSON.parse(extractText(scored)).asOf).toBe("2026-12-01");
    } finally {
      await closeQuietly(conn.client, conn.transport);
      await rm(dir, { recursive: true, force: true });
    }
  }, 20_000);

  test("deep-scan: no full PAN appears in any tool response text or structured payload", () => {
    const fromTexts = responseTexts.flatMap((text) => text.match(PAN_RE_GLOBAL) ?? []);
    const fromStructured = structuredPayloads.flatMap((payload) =>
      collectStrings(payload).flatMap((text) => text.match(PAN_RE_GLOBAL) ?? []),
    );

    // The scan is real: the same regex does detect a full PAN when one is present.
    expect("AAHCK4821M".match(PAN_RE_GLOBAL)).toEqual(["AAHCK4821M"]);
    expect(responseTexts.length).toBeGreaterThan(440);
    expect(structuredPayloads.length).toBeGreaterThan(440);

    expect(fromTexts).toEqual([]);
    expect(fromStructured).toEqual([]);
  });
});
