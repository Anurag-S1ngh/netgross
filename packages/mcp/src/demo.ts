/**
 * NetGross MCP demo client.
 *
 * Run it with `bun scripts/mcp-demo.ts` (that entry point just imports `runDemo` from
 * here, because `@modelcontextprotocol/sdk` lives in `packages/mcp/node_modules` and a bare
 * SDK import inside the root `scripts/` folder would not resolve without adding the SDK to
 * the root package.json).
 *
 * What it does: spawns `src/server.ts` over stdio with the SDK's `Client` +
 * `StdioClientTransport`, calls all four tools with representative inputs and prints a short
 * human-readable transcript. Draft bodies are fetched over the protocol but never printed,
 * and the transcript is scanned for full PANs before anything reaches stdout.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- demo-only loose view of JSON responses
type Json = Record<string, any>;

type ToolCall = {
  name: string;
  args: Record<string, unknown>;
  isError: boolean;
  text: string;
  json: Json;
};

const PAN_RE = /[A-Z]{5}[0-9]{4}[A-Z]/;
const PAN_RE_G = /[A-Z]{5}[0-9]{4}[A-Z]/g;

const truncate = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

/** Connect, run the demo calls, print the transcript. Throws on transport/protocol failure. */
export const runDemo = async (): Promise<void> => {
  const serverEntry = resolve(import.meta.dir, "server.ts");
  const baseEnv = getDefaultEnvironment();
  const override = process.env.NETGROSS_DEMO_DATA;
  const transport = new StdioClientTransport({
    command: process.execPath, // the bun binary running this script
    args: [serverEntry],
    env: override ? { ...baseEnv, NETGROSS_DEMO_DATA: override } : baseEnv,
    stderr: "inherit",
  });
  const client = new Client({ name: "netgross-mcp-demo", version: "0.1.0" });

  const lines: string[] = [];
  const scanned: string[] = [];
  const say = (line = ""): void => {
    lines.push(line);
  };

  const call = async (name: string, args: Record<string, unknown>): Promise<ToolCall> => {
    const raw = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content?: unknown;
    };
    const content = Array.isArray(raw.content) ? (raw.content as Array<{ type?: string; text?: string }>) : [];
    const text = content
      .filter((part) => part?.type === "text" && typeof part.text === "string")
      .map((part) => part.text as string)
      .join("\n");
    scanned.push(text);
    let json: Json;
    try {
      json = JSON.parse(text) as Json;
    } catch {
      json = { raw: text };
    }
    return { name, args, isError: raw.isError === true, text, json };
  };

  await client.connect(transport);
  try {
    const listed = await client.listTools();
    scanned.push(JSON.stringify(listed));
    const info = client.getServerVersion();

    say("NetGross MCP demo (stdio)");
    say(`server : ${info?.name ?? "?"} ${info?.version ?? "?"}`);
    say(`tools  : ${listed.tools.map((t) => t.name).join(", ")}`);
    say("");

    // 1) explain_invoice — equation, linked exceptions/drafts, audit trail.
    const inv = await call("explain_invoice", { invoice_id: "INV-2026-1008" });
    say(`▸ explain_invoice ${JSON.stringify(inv.args)}`);
    if (inv.isError) {
      say(`  isError: ${inv.json.error}`);
    } else {
      const d = inv.json;
      say(`  ${d.customer.name} (${d.customer.id}) · ${d.status} · ${d.date} · "${d.description}"`);
      say(`  ${d.equationRupees}`);
      say(`  equation: ${d.equation}`);
      say(
        `  TDS by law ${d.lawTdsRupees} · deducted ${d.deductedRupees ?? "—"} (${d.deductedFrom ?? "n/a"}) · statement ${d.statement ?? "—"}`,
      );
      const exText = (d.exceptions as Json[])
        .map((e) => `${e.id} ${e.typeLabel} ${e.amountRupees} → ${e.ownerLabel}`)
        .join("; ");
      say(`  exceptions (${d.exceptions.length}): ${exText || "none"}`);
      const drText = (d.drafts as Json[]).map((x) => `${x.id} [${x.kind}] "${x.subject}"`).join("; ");
      say(`  drafts (${d.drafts.length}): ${drText || "none"}`);
      const auditText = (d.auditTrail as Json[]).map((a) => `${a.id} ${a.actor}/${a.kind}`).join(" · ");
      say(`  auditTrail (${d.auditTrail.length}): ${auditText}`);
    }
    say("");

    // 2) list_exceptions — one exception type.
    const byType = await call("list_exceptions", { type: "deducted_not_deposited" });
    say(`▸ list_exceptions ${JSON.stringify(byType.args)}`);
    if (byType.isError) {
      say(`  isError: ${byType.json.error}`);
    } else {
      const d = byType.json;
      say(
        `  ${d.summary.count} exceptions · total ${d.summary.totalRupees} · recoverable ${d.summary.recoverableCount} (${d.summary.recoverableRupees})`,
      );
      const owners = (d.byOwner as Json[]).map((g) => `${g.ownerLabel}: ${g.count} / ${g.totalRupees}`).join(" · ");
      say(`  byOwner: ${owners}`);
      const first = (d.exceptions as Json[])[0];
      if (first) {
        say(`  largest: ${first.id} ${first.amountRupees} on ${first.invoiceId} — ${truncate(String(first.why), 96)}`);
      }
      const last = (d.exceptions as Json[])[d.exceptions.length - 1];
      if (last && d.exceptions.length > 1) {
        say(`  smallest: ${last.id} ${last.amountRupees} on ${last.invoiceId}`);
      }
    }
    say("");

    // 3) list_exceptions — recoverable only, showing the grouped totals.
    const rec = await call("list_exceptions", { recoverable_only: true });
    say(`▸ list_exceptions ${JSON.stringify(rec.args)}`);
    if (!rec.isError) {
      const d = rec.json;
      say(
        `  ${d.summary.count} exceptions · total ${d.summary.totalRupees} · recoverable ${d.summary.recoverableCount} (${d.summary.recoverableRupees})`,
      );
      const types = (d.byType as Json[]).map((g) => `${g.typeLabel}: ${g.count} / ${g.totalRupees}`).join(" · ");
      say(`  byType: ${types}`);
    }
    say("");

    // 4) draft_followup — full draft is fetched but its body is deliberately not printed.
    const draft = await call("draft_followup", { draft_id: "DR-008" });
    say(`▸ draft_followup ${JSON.stringify(draft.args)}`);
    if (draft.isError) {
      say(`  isError: ${draft.json.error}`);
    } else {
      const d = draft.json;
      say(`  ${d.count} draft(s) · sent: ${d.sent}`);
      for (const x of d.drafts as Json[]) {
        say(`  ${x.id} [${x.kind} / ${x.kindLabel}] → ${x.customerName} <${x.to ?? "internal"}>`);
        say(`    subject: ${x.subject}`);
        say(
          `    amount ${x.amountRupees} · related invoices: ${x.relatedInvoiceIds.length} · body: ${String(x.body).length} chars (not printed)`,
        );
      }
      say(`  note: ${d.note}`);
    }
    const draftByInvoice = await call("draft_followup", { invoice_id: "INV-2026-1008" });
    const linkedIds = (draftByInvoice.json.drafts as Json[] | undefined)?.map((x) => x.id).join(", ") ?? "";
    say(
      `▸ draft_followup {"invoice_id":"INV-2026-1008"} → ${draftByInvoice.json.count} draft(s): ${linkedIds || "none"} (never sent)`,
    );
    const noDraft = await call("draft_followup", { draft_id: "DR-999" });
    const availableIds = ((noDraft.json.availableDrafts as Json[] | undefined) ?? []).map((x) => `${x.id}`).join(", ");
    say(`▸ draft_followup {"draft_id":"DR-999"} → count ${noDraft.json.count} · available: ${availableIds}`);
    say(`  message: ${noDraft.json.message}`);
    say("");

    // 5) deductor_scorecard — full portfolio, top rows.
    const score = await call("deductor_scorecard", {});
    say(`▸ deductor_scorecard ${JSON.stringify(score.args)}`);
    if (score.isError) {
      say(`  isError: ${score.json.error}`);
    } else {
      const d = score.json;
      const t = d.totals;
      say(
        `  ${d.count} deductors · ${t.invoices} invoices · billed ${t.billedRupees} · TDS by law ${t.tdsByLawRupees} · credit proven ${t.tdsProvenRupees}`,
      );
      say(`  recoverable ${t.recoverableRupees} · ${t.exceptions} exceptions · ${t.reviewItems} review items · as of ${d.asOf}`);
      say("  top by recoverable:");
      for (const x of (d.deductors as Json[]).slice(0, 5)) {
        say(
          `    ${x.id} ${x.name} (${x.tanMasked}) — recoverable ${x.recoverableRupees} · exceptions ${x.exceptions} · review ${x.reviewItems}`,
        );
      }
      const withMoney = (d.deductors as Json[]).filter((x) => x.recoverablePaise > 0).length;
      say(`    … ${Math.max(0, d.count - 5)} more (${withMoney} of ${d.count} deductors have recoverable amounts)`);
    }
    say("");

    // 6) error handling — unknown invoice returns isError, no invented data.
    const missing = await call("explain_invoice", { invoice_id: "INV-2026-9999" });
    say(`▸ explain_invoice {"invoice_id":"INV-2026-9999"} → isError: ${missing.isError}`);
    say(`  ${missing.json.error}`);
    say("");

    const panHits = scanned.flatMap((text) => text.match(PAN_RE_G) ?? []);
    say(
      `PAN scan: ${panHits.length === 0 ? "clean" : `${panHits.length} full PAN-like match(es)`} across ${scanned.length} tool responses (regex ${PAN_RE.source}).`,
    );
  } finally {
    await client.close().catch(() => {});
  }

  const transcript = lines.join("\n");
  // Final guard: never print a full PAN even if a snapshot contained one.
  if (PAN_RE.test(transcript)) {
    throw new Error("Refusing to print the demo transcript because it contains a full PAN-like string.");
  }
  process.stdout.write(`${transcript}\n`);
};
