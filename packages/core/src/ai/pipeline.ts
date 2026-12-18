/**
 * Full run: rules → email proposals → reconcile → investigator on what is still open →
 * final reconcile with every proposal re-verified in code.
 *
 * If the LLM is down (or --simulate-outage), every AI step reports `llm_unavailable` and the
 * result is exactly the rules-only result plus review items saying why. Nothing is guessed.
 */
import type { LlmClient } from "../llm/client.ts";
import { reconcile } from "../recon/reconcile.ts";
import type { Observed, Proposal, ReconException, ReconResult } from "../recon/types.ts";
import { type EmailFinding, emailProposals } from "./emails.ts";
import { type Investigation, investigate } from "./investigator.ts";

export type Layers = { emails: boolean; investigator: boolean };

export type AiRun = {
  result: ReconResult;
  rulesOnly: ReconResult;
  findings: EmailFinding[];
  investigations: Investigation[];
  proposals: Proposal[];
  security: { emailId: string; detail: string[] }[];
  llm: { requests: number; cached: number; failures: number; promptTokens: number; completionTokens: number } | null;
};

/** Exception types that are review items, not findings about money (never scored as exceptions). */
export const REVIEW_TYPES = new Set(["ambiguous_allocation", "llm_unavailable", "needs_human", "document_disagreement", "prompt_injection"]);

export const reconcileWithAi = async (obs: Observed, llm: LlmClient | null, layers: Layers = { emails: true, investigator: true }): Promise<AiRun> => {
  const rulesOnly = await reconcile(obs);
  let findings: EmailFinding[] = [];
  let investigations: Investigation[] = [];
  let proposals: Proposal[] = [];
  let state = rulesOnly;

  if (llm && layers.emails) {
    const e = await emailProposals(obs, rulesOnly, llm);
    findings = e.findings;
    proposals = e.proposals;
    state = proposals.length ? await reconcile(obs, { proposals }) : rulesOnly;
  }
  if (llm && layers.investigator) {
    const targets = state.receipts.filter((r) => r.status === "needs_review" && r.customerId !== null).map((r) => r.receiptId);
    const inv = await investigate(obs, state, targets, llm);
    investigations = inv.investigations;
    proposals = [...proposals, ...inv.proposals];
  }
  const result = proposals.length ? await reconcile(obs, { proposals }) : state;

  /* review notes */
  const extra: ReconException[] = [];
  const note = (type: ReconException["type"], o: Partial<ReconException> & { why: string }) =>
    extra.push({ type, invoiceId: null, receiptId: null, amount: 0, owner: "accounts_receivable", decisionId: "", ...o });
  const stillReview = new Set(result.receipts.filter((r) => r.status === "needs_review").map((r) => r.receiptId));
  const amountOf = (id: string) => obs.receipts.find((r) => r.id === id)?.amount ?? 0;
  if (!llm) {
    for (const id of stillReview) {
      note("llm_unavailable", { receiptId: id, amount: amountOf(id), why: "AI layer unavailable; left for review with the rules-level result" });
    }
  }
  for (const f of findings.filter((x) => x.status === "llm_unavailable" && x.receiptId === null)) {
    note("llm_unavailable", { why: `email ${f.emailId} not read: ${f.problems.join("; ")}` });
  }
  for (const i of investigations) {
    if (!stillReview.has(i.receiptId)) {
      continue;
    }
    const verdict = result.verdicts.find((v) => v.receiptId === i.receiptId && v.source === "agent");
    const why = i.outcome === "proposed" && verdict && !verdict.accepted ? `investigator proposal rejected by the verifier (${verdict.reasons.join("; ")}). Agent's reasoning: ${i.note}` : i.outcome === "llm_unavailable" ? `AI unavailable: ${i.note}` : `investigator: ${i.note}`;
    note(i.outcome === "llm_unavailable" ? "llm_unavailable" : "needs_human", { receiptId: i.receiptId, amount: amountOf(i.receiptId), why });
  }
  for (const f of findings.filter((x) => x.status === "disagreement")) {
    note("document_disagreement", { why: `email ${f.emailId}: ${f.problems.join("; ")}` });
  }
  const security = findings.filter((f) => f.injection.length).map((f) => ({ emailId: f.emailId, detail: f.injection }));
  for (const s of security) {
    note("prompt_injection", { owner: "accounts_receivable", why: `email ${s.emailId} contains text aimed at an automated system; it was treated as data and ignored: ${s.detail.join(" | ")}` });
  }
  result.exceptions.push(...extra);

  return { result, rulesOnly, findings, investigations, proposals, security, llm: llm ? { ...llm.usage } : null };
};
