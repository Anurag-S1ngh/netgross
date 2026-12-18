import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Waterfall } from "@/components/Waterfall";
import { draftById, exceptionById, invoiceById } from "@/lib/demo";
import {
  ACTOR_LABELS,
  DEDUCTED_FROM_LABELS,
  inr,
  NATURE_LABELS,
  STATEMENT_LABELS,
  STATUS_LABELS,
} from "@/lib/format";
import type { DemoDraft, DemoException } from "@/lib/types";

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  return { title: `${decodeURIComponent(id)} — invoice` };
}

const statusChip = (status: string) =>
  status === "settled" ? "chip-ok" : status === "settled_with_exception" ? "chip-warn" : status === "partly_open" ? "chip-info" : "chip-neutral";

export default async function InvoiceDetailPage({ params }: { params: Params }) {
  const { id } = await params;
  const invoice = invoiceById.get(decodeURIComponent(id));
  if (!invoice) {
    notFound();
  }
  const exceptions = invoice.exceptionIds.map((eid) => exceptionById.get(eid)).filter((e): e is DemoException => Boolean(e));
  const drafts = invoice.draftIds.map((did) => draftById.get(did)).filter((d): d is DemoDraft => Boolean(d));
  const deductedText =
    invoice.deducted === null
      ? "Not proven from a receipt or statement yet"
      : `${inr(invoice.deducted)}${invoice.deductedFrom ? ` · via ${DEDUCTED_FROM_LABELS[invoice.deductedFrom]}` : ""}`;

  return (
    <div className="wrap">
      <Link className="back-link" href="/invoices">
        ← All invoices
      </Link>
      <div className="invoice-head">
        <div className="invoice-title">
          <p className="eyebrow">
            {invoice.customerName} · credited {invoice.date}
          </p>
          <h1 style={{ fontSize: "clamp(2rem, 4vw, 3rem)" }}>{invoice.id}</h1>
          <p className="lede">
            {NATURE_LABELS[invoice.nature] ?? invoice.nature} — {invoice.description}
          </p>
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 8 }}>
          <span className={`chip ${statusChip(invoice.status)}`}>{STATUS_LABELS[invoice.status] ?? invoice.status}</span>
          <span className="muted mono">{invoice.act}</span>
        </div>
      </div>

      <div className="section stack">
        <section className="card" aria-labelledby="invoice-equation">
          <div className="section-head" style={{ marginBottom: 12 }}>
            <div>
              <h2 id="invoice-equation">Invoice equation</h2>
              <p className="muted">
                Gross invoice = cash received + TDS credit proven in 26AS / Form 168 + open balance. All amounts are integer
                paise.
              </p>
            </div>
          </div>
          <Waterfall
            gross={invoice.gross}
            cash={invoice.cash}
            tdsProven={invoice.tdsProven}
            open={invoice.open}
            label={`Invoice ${invoice.id}`}
          />
        </section>

        <div className="detail-grid">
          <section className="card" aria-labelledby="tds-position">
            <h2 id="tds-position" style={{ fontSize: "1.4rem", marginBottom: 12 }}>
              TDS position
            </h2>
            <dl className="kv">
              <dt>Regime</dt>
              <dd>{invoice.act}</dd>
              <dt>TDS the law requires</dt>
              <dd className="mono">{inr(invoice.lawTds)}</dd>
              <dt>Deducted by customer</dt>
              <dd className="mono">{deductedText}</dd>
              <dt>Statement credit proven</dt>
              <dd className="mono">{inr(invoice.tdsProven)}</dd>
              <dt>Statement</dt>
              <dd>{invoice.statement ? (STATEMENT_LABELS[invoice.statement] ?? invoice.statement) : "No live statement row linked yet"}</dd>
              <dt>Statement row(s)</dt>
              <dd className="mono">{invoice.rowIds.length ? invoice.rowIds.join(", ") : "—"}</dd>
              <dt>Duplicate rows ignored</dt>
              <dd className="mono">{invoice.duplicateRowIds.length ? invoice.duplicateRowIds.join(", ") : "—"}</dd>
              <dt>Taxable value / GST</dt>
              <dd className="mono">
                {inr(invoice.taxable)} + {inr(invoice.gst)} {invoice.gstShownSeparately ? "(GST shown separately)" : "(GST not shown separately)"}
              </dd>
              <dt>PO number</dt>
              <dd className="mono">{invoice.poNumber ?? "—"}</dd>
            </dl>
          </section>

          <section className="card" aria-labelledby="matched-receipts">
            <h2 id="matched-receipts" style={{ fontSize: "1.4rem", marginBottom: 12 }}>
              Matched receipts
            </h2>
            {invoice.receipts.length === 0 ? (
              <p className="muted">No cash matched to this invoice yet.</p>
            ) : (
              <ul className="ex-list">
                {invoice.receipts.map((r) => (
                  <li className="ex-row" key={`${r.receiptId}-${r.cash}-${r.tds}`}>
                    <div className="ex-main">
                      <div className="ex-title">
                        <span className="ex-type mono">{r.receiptId}</span>
                        <span className="chip chip-neutral">{r.rail.toUpperCase()}</span>
                      </div>
                      <p className="ex-why">
                        {r.date} · receipt total {inr(r.amount)} · applied cash {inr(r.cash)} + TDS {inr(r.tds)}
                      </p>
                    </div>
                    <div className="ex-amount">{inr(r.cash + r.tds)}</div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <section className="card" aria-labelledby="invoice-exceptions">
          <h2 id="invoice-exceptions" style={{ fontSize: "1.4rem", marginBottom: 12 }}>
            Exceptions on this invoice ({exceptions.length})
          </h2>
          {exceptions.length === 0 ? (
            <p className="muted">No exceptions on this invoice.</p>
          ) : (
            <ul className="ex-list">
              {exceptions.map((e) => (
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
                      <span>{e.ownerLabel}</span>
                      <span className="mono">{e.id}</span>
                      <span className="mono">decision {e.decisionId}</span>
                    </div>
                  </div>
                  <div className="ex-amount">{e.amount > 0 ? inr(e.amount) : <span className="muted">—</span>}</div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card" aria-labelledby="invoice-drafts">
          <h2 id="invoice-drafts" style={{ fontSize: "1.4rem", marginBottom: 12 }}>
            Drafts for this invoice ({drafts.length})
          </h2>
          {drafts.length === 0 ? (
            <p className="muted">No follow-up draft for this invoice.</p>
          ) : (
            <ul className="ex-list">
              {drafts.map((d) => (
                <li className="ex-row" key={d.id}>
                  <div className="ex-main">
                    <div className="ex-title">
                      <span className="chip chip-info">{d.kindLabel}</span>
                      <span className="mono muted" style={{ fontSize: "0.76rem" }}>
                        {d.id}
                      </span>
                    </div>
                    <p className="ex-why">{d.subject}</p>
                    <div className="ex-meta">
                      <Link href="/#approvals">Open the approval queue</Link>
                      <span>Drafts only — nothing has been sent.</span>
                    </div>
                  </div>
                  {d.amount > 0 && <div className="ex-amount">{inr(d.amount)}</div>}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card" aria-labelledby="audit-trail">
          <h2 id="audit-trail" style={{ fontSize: "1.4rem", marginBottom: 6 }}>
            Audit trail
          </h2>
          <p className="muted" style={{ marginBottom: 14 }}>
            Every decision that produced or checked this invoice&apos;s numbers, with its inputs hash. {invoice.audit.length} entries.
          </p>
          {invoice.audit.length === 0 ? (
            <p className="muted">No decisions recorded for this invoice.</p>
          ) : (
            <ol className="audit-list">
              {invoice.audit.map((a) => (
                <li className="audit-item" key={a.id}>
                  <div className="audit-head">
                    <span className="chip chip-neutral">{ACTOR_LABELS[a.actor] ?? a.actor}</span>
                    <span className="mono muted" style={{ fontSize: "0.78rem" }}>
                      {a.id} · {a.kind}
                    </span>
                  </div>
                  <p className="audit-summary">{a.summary}</p>
                  {a.evidence.length > 0 && (
                    <ul className="audit-evidence">
                      {a.evidence.map((ev, i) => (
                        <li key={i}>{ev}</li>
                      ))}
                    </ul>
                  )}
                  <p className="audit-meta mono">inputs hash {a.inputsHash}</p>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}
