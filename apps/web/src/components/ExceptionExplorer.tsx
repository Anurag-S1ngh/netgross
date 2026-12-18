"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { inr, num } from "@/lib/format";
import type { DemoException, Owner } from "@/lib/types";

const OWNER_ORDER: Owner[] = ["customer", "tax", "accounts_receivable"];
const OWNER_LABELS: Record<Owner, string> = {
  customer: "Customer follow-up",
  tax: "Tax & compliance",
  accounts_receivable: "Accounts receivable",
};

type Filter = { id: string; label: string; match: (e: DemoException) => boolean };
const FILTERS: Filter[] = [
  { id: "all", label: "All", match: () => true },
  { id: "recoverable", label: "Recoverable only", match: (e) => e.recoverable },
  { id: "deducted_not_deposited", label: "Deducted, not deposited", match: (e) => e.type === "deducted_not_deposited" },
  { id: "tds_short_deducted", label: "TDS short-deducted", match: (e) => e.type === "tds_short_deducted" },
  { id: "credit_wrong_pan", label: "Wrong PAN", match: (e) => e.type === "credit_wrong_pan" },
  { id: "certificate_missing", label: "Certificates missing", match: (e) => e.type === "certificate_missing" },
];

export function ExceptionExplorer({ exceptions, initialType }: { exceptions: DemoException[]; initialType?: string }) {
  const filters = useMemo<Filter[]>(() => {
    if (initialType && !FILTERS.some((f) => f.id === initialType)) {
      const label = exceptions.find((e) => e.type === initialType)?.typeLabel ?? initialType.replaceAll("_", " ");
      return [...FILTERS, { id: initialType, label, match: (e) => e.type === initialType }];
    }
    return FILTERS;
  }, [exceptions, initialType]);

  const [active, setActive] = useState(() => (filters.some((f) => f.id === initialType) ? (initialType as string) : "all"));
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const current = filters.find((f) => f.id === active) ?? filters[0]!;
  const filtered = useMemo(() => exceptions.filter(current.match), [exceptions, current]);
  const total = useMemo(() => filtered.reduce((s, e) => s + e.amount, 0), [filtered]);

  const groups = useMemo(() => {
    return OWNER_ORDER.map((owner) => ({ owner, items: filtered.filter((e) => e.owner === owner) })).filter((g) => g.items.length > 0);
  }, [filtered]);

  return (
    <div>
      <div className="filter-bar" role="group" aria-label="Filter exceptions by kind">
        {filters.map((f) => (
          <button key={f.id} type="button" className="filter-btn" aria-pressed={active === f.id} onClick={() => setActive(f.id)}>
            {f.label}
          </button>
        ))}
      </div>
      <p className="muted" aria-live="polite" style={{ marginBottom: 14 }}>
        Showing {num(filtered.length)} of {num(exceptions.length)} exceptions · total value {inr(total)}
      </p>

      {groups.length === 0 ? (
        <p className="ex-empty">No exceptions match this filter.</p>
      ) : (
        groups.map((g) => {
          const showAll = active !== "all" || expanded[g.owner];
          const visible = showAll ? g.items : g.items.slice(0, 6);
          const sum = g.items.reduce((s, e) => s + e.amount, 0);
          return (
            <section className="owner-group" key={g.owner} aria-labelledby={`owner-${g.owner}`}>
              <div className="owner-head">
                <h3 id={`owner-${g.owner}`}>
                  {OWNER_LABELS[g.owner]} <span className="chip chip-neutral">{num(g.items.length)}</span>
                </h3>
                <span className="muted mono">{inr(sum)}</span>
              </div>
              <ul className="ex-list">
                {visible.map((e) => (
                  <li className="ex-row" key={e.id}>
                    <div className="ex-main">
                      <div className="ex-title">
                        <span className="ex-type">{e.typeLabel}</span>
                        {e.recoverable ? <span className="chip chip-ok">Recoverable</span> : <span className="chip chip-neutral">Review item</span>}
                        <span className="mono muted" style={{ fontSize: "0.76rem" }}>
                          {e.type}
                        </span>
                      </div>
                      <p className="ex-why">{e.why}</p>
                      <div className="ex-meta">
                        {e.invoiceId ? <Link href={`/invoices/${e.invoiceId}`}>Invoice {e.invoiceId}</Link> : null}
                        {e.receiptId && <span>Receipt {e.receiptId}</span>}
                        <span className="mono">{e.id}</span>
                        <span className="mono">decision {e.decisionId}</span>
                      </div>
                    </div>
                    <div className="ex-amount">{e.amount > 0 ? inr(e.amount) : <span className="muted">—</span>}</div>
                  </li>
                ))}
              </ul>
              {!showAll && g.items.length > visible.length && (
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  style={{ marginTop: 10 }}
                  onClick={() => setExpanded((prev) => ({ ...prev, [g.owner]: true }))}
                >
                  Show all {num(g.items.length)} in {OWNER_LABELS[g.owner]}
                </button>
              )}
            </section>
          );
        })
      )}
    </div>
  );
}
