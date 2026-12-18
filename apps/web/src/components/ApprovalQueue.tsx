"use client";

import { useEffect, useMemo, useState } from "react";
import { inr } from "@/lib/format";
import type { DemoDraft } from "@/lib/types";

type Decision = "approved" | "rejected";
type DecisionMap = Record<string, Decision>;
const STORAGE_KEY = "netgross.demo.approvals.v1";

export function ApprovalQueue({ drafts }: { drafts: DemoDraft[] }) {
  const [decisions, setDecisions] = useState<DecisionMap>({});
  const [hydrated, setHydrated] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === "object") {
          const clean: DecisionMap = {};
          for (const d of drafts) {
            const v = (parsed as Record<string, unknown>)[d.id];
            if (v === "approved" || v === "rejected") {
              clean[d.id] = v;
            }
          }
          setDecisions(clean);
        }
      }
    } catch {
      // ignore unavailable storage
    }
    setHydrated(true);
  }, [drafts]);

  const persist = (next: DecisionMap) => {
    setDecisions(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // storage may be unavailable in private mode; state still works for this session
    }
  };

  const counts = useMemo(() => {
    let approved = 0;
    let rejected = 0;
    for (const d of drafts) {
      if (decisions[d.id] === "approved") approved += 1;
      if (decisions[d.id] === "rejected") rejected += 1;
    }
    return { approved, rejected, pending: drafts.length - approved - rejected };
  }, [decisions, drafts]);

  const decide = (draft: DemoDraft, decision: Decision) => {
    const next = { ...decisions, [draft.id]: decision };
    persist(next);
    setAnnouncement(
      `${decision === "approved" ? "Approved" : "Rejected"} ${draft.kindLabel} for ${draft.customerName ?? "internal use"}: ${draft.subject}. Recorded in this demo only; nothing has been sent.`,
    );
  };

  const undo = (draft: DemoDraft) => {
    const next = { ...decisions };
    delete next[draft.id];
    persist(next);
    setAnnouncement(`Decision undone for ${draft.kindLabel}: ${draft.subject}. Back to pending.`);
  };

  const reset = () => {
    persist({});
    setAnnouncement("All demo decisions cleared. Every draft is pending again.");
  };

  return (
    <div>
      <div className="approval-summary">
        <span>
          <strong>{counts.pending}</strong> pending
        </span>
        <span>
          <strong>{counts.approved}</strong> approved
        </span>
        <span>
          <strong>{counts.rejected}</strong> rejected
        </span>
        {hydrated && (counts.approved > 0 || counts.rejected > 0) && (
          <button type="button" className="btn btn-secondary btn-small" onClick={reset}>
            Reset demo decisions
          </button>
        )}
      </div>
      <p className="visually-hidden" role="status" aria-live="polite">
        {announcement}
      </p>
      <div className="approval-list">
        {drafts.map((d) => {
          const state = decisions[d.id];
          const meta = [d.customerName, d.to ? `to ${d.to}` : "internal note"].filter(Boolean).join(" · ");
          return (
            <article
              className={`draft-card${d.kind === "certificate_request" ? " is-featured" : ""}`}
              key={d.id}
              data-status={state ?? "pending"}
              aria-labelledby={`draft-${d.id}-title`}
            >
              <div className="draft-top">
                <div className="draft-title">
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                    <span className="chip chip-info">{d.kindLabel}</span>
                    <span className="mono muted" style={{ fontSize: "0.78rem" }}>
                      {d.id}
                    </span>
                    {state === "approved" && <span className="chip chip-ok">Approved — nothing sent</span>}
                    {state === "rejected" && <span className="chip chip-neutral">Rejected</span>}
                  </div>
                  <h3 id={`draft-${d.id}-title`} className="draft-subject">
                    {d.subject}
                  </h3>
                  <p className="draft-meta">{meta}</p>
                </div>
                {d.amount > 0 && (
                  <p className="draft-amount" aria-label={`Amount ${inr(d.amount)}`}>
                    {inr(d.amount)}
                  </p>
                )}
              </div>
              <details>
                <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: "0.9rem" }}>Preview draft text</summary>
                <pre className="draft-body">{d.body}</pre>
              </details>
              <div className="draft-actions">
                {!state ? (
                  <>
                    <button
                      type="button"
                      className="btn btn-primary btn-small"
                      onClick={() => decide(d, "approved")}
                      aria-label={`Approve ${d.kindLabel} for ${d.customerName ?? "internal use"}: ${d.subject}`}
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-small"
                      onClick={() => decide(d, "rejected")}
                      aria-label={`Reject ${d.kindLabel} for ${d.customerName ?? "internal use"}: ${d.subject}`}
                    >
                      Reject
                    </button>
                  </>
                ) : (
                  <>
                    <span className="draft-status">{state === "approved" ? "Approved for sending (demo only — not sent)" : "Rejected (not sent)"}</span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-small"
                      onClick={() => undo(d)}
                      aria-label={`Undo decision for ${d.kindLabel}: ${d.subject}`}
                    >
                      Undo
                    </button>
                  </>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
