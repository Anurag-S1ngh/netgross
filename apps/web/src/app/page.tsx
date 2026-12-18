import Link from "next/link";
import { ApprovalQueue } from "@/components/ApprovalQueue";
import { ExceptionExplorer } from "@/components/ExceptionExplorer";
import { Waterfall } from "@/components/Waterfall";
import { demo } from "@/lib/demo";
import { inr, num } from "@/lib/format";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function HomePage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const typeParam = typeof sp.type === "string" ? sp.type : undefined;
  const s = demo.summary;
  const byType = new Map(s.recoverableByType.map((t) => [t.type, t]));
  const notDeposited = byType.get("deducted_not_deposited");
  const totalRegimeCount = demo.quarters.reduce((n, q) => n + q.regimeMismatchCount, 0);
  const totalRegimeAmount = demo.quarters.reduce((n, q) => n + q.regimeMismatchAmount, 0);

  return (
    <>
      <div className="wrap" id="overview">
        <section className="hero" aria-labelledby="overview-title">
          <div className="hero-copy">
            <p className="eyebrow">Synthetic demo · seed 1 · as of {demo.asOf}</p>
            <h1 id="overview-title">Every invoice proved to the paisa.</h1>
            <p className="lede">
              Customers pay you net of TDS, so a bank credit almost never equals an invoice. NetGross proves each invoice as
              cash received plus TDS credit actually present in old AIS / 26AS or Form 168 — and sends every unexplained
              rupee to a person, never to a guess.
            </p>
            <p className="formula">gross = cash received + TDS credit proven + open balance</p>
          </div>
          <aside className="hero-target" aria-labelledby="target-title">
            <p className="eyebrow">Start here · recoverable now</p>
            <p className="target-label" id="target-title">
              Deducted, not deposited
            </p>
            <p className="target-amount">{inr(notDeposited?.amount ?? 0)}</p>
            <p className="muted">
              across {notDeposited?.count ?? 0} invoices: customers deducted TDS and claimed it, but it is not in our Form 168 or
              26AS.
            </p>
            <div className="actions-row">
              <Link className="btn btn-primary" href="/?type=deducted_not_deposited#exceptions">
                Review these {notDeposited?.count ?? 0} exceptions
              </Link>
              <Link className="btn btn-secondary" href="#approvals">
                Approval queue ({s.draftCount})
              </Link>
            </div>
          </aside>
        </section>

        <section className="stat-grid" aria-label="Reconciliation summary">
          <article className="card stat-card">
            <p className="stat-label">Open gap</p>
            <p className="stat-value">{inr(s.openGap)}</p>
            <p className="stat-note">
              on {s.openInvoiceCount} open or part-paid invoices · {num(s.settledCount)} of {num(s.invoiceCount)} settled
            </p>
          </article>
          <article className="card stat-card">
            <p className="stat-label">Explained</p>
            <p className="stat-value">{inr(s.explained)}</p>
            <p className="stat-note">cash matched + TDS credit proven in a statement</p>
          </article>
          <article className="card stat-card">
            <p className="stat-label">Recoverable</p>
            <p className="stat-value">{inr(s.recoverable)}</p>
            <p className="stat-note">
              {s.recoverableByType.reduce((n, t) => n + t.count, 0)} exceptions across short deduction, non-deposit and wrong PAN
            </p>
          </article>
          <article className="card stat-card">
            <p className="stat-label">Actions queued</p>
            <p className="stat-value">{s.draftCount}</p>
            <p className="stat-note">
              including {s.certificateRequestCount} certificate request · <Link href="#approvals">open approval queue</Link>
            </p>
          </article>
        </section>
      </div>

      <div className="wrap">
        <section className="section" aria-labelledby="recoverable-title">
          <div className="section-head">
            <div>
              <h2 id="recoverable-title">Recoverable now</h2>
              <p className="muted">Money a customer already took out of our payment. Each exception explains the exact gap.</p>
            </div>
            <p className="muted">
              Adversarial emails ignored: <strong>{s.injectedEmailsIgnored}</strong>
            </p>
          </div>
          <div className="recover-grid">
            {s.recoverableByType.map((t) => (
              <article className={`recover-card ${t.type === "deducted_not_deposited" ? "is-target" : ""}`} key={t.type}>
                <p className="recover-label">{t.label}</p>
                <p className="recover-amount">{inr(t.amount)}</p>
                <p className="recover-meta">
                  {t.count} invoice{t.count === 1 ? "" : "s"} ·{" "}
                  <Link href={`/?type=${t.type}#exceptions`}>View {t.label} exceptions</Link>
                </p>
              </article>
            ))}
          </div>
        </section>

        <section className="section two-col" aria-labelledby="equation-title">
          <div className="card">
            <div className="section-head" style={{ marginBottom: 10 }}>
              <div>
                <h2 id="equation-title">Invoice equation</h2>
                <p className="muted">All {num(s.invoiceCount)} invoices, in integer paise.</p>
              </div>
            </div>
            <Waterfall gross={s.totalInvoiced} cash={s.cashReceived} tdsProven={s.tdsProven} open={s.openGap} label="All invoices" />
          </div>
          <div className="card stack">
            <div>
              <h3>What counts as explained</h3>
              <p className="muted">Nothing is cleared without proof.</p>
            </div>
            <ul className="audit-evidence" style={{ paddingLeft: 20, margin: 0, fontSize: "0.93rem", color: "var(--ink)" }}>
              <li>
                <strong>Cash received</strong> matched to a receipt by invoice reference, unique exact allocation, or a verified
                email proposal.
              </li>
              <li>
                <strong>TDS credit proven</strong> in old AIS / 26AS (Jan–Mar 2026) or Form 168 (Apr–Sep 2026), counted once even
                when a correction filing repeats a row.
              </li>
              <li>
                <strong>Open balance</strong> stays open until proof exists; recoverable is only the subset backed by a detected
                exception.
              </li>
            </ul>
            <div className="callout">
              <p>
                <strong>{num(s.settledCount)} of {num(s.invoiceCount)}</strong> invoices are settled to the paisa. Every other
                invoice sits in the exception queue with its owner and evidence.
              </p>
            </div>
          </div>
        </section>

        <section className="section" id="exceptions" aria-labelledby="exceptions-title">
          <div className="section-head">
            <div>
              <h2 id="exceptions-title">Exception queue</h2>
              <p className="muted">Grouped by who can fix it. Amounts are integer paise in the data, shown in rupees.</p>
            </div>
            <p className="muted">{num(demo.exceptions.length)} exceptions in this demo</p>
          </div>
          <ExceptionExplorer key={typeParam ?? "all"} exceptions={demo.exceptions} initialType={typeParam} />
        </section>

        <section className="section" id="approvals" aria-labelledby="approvals-title">
          <div className="section-head">
            <div>
              <h2 id="approvals-title">Approval queue</h2>
              <p className="muted">
                Review-first: every follow-up is a draft. Approve or reject here; nothing is sent from this demo. Approvals stay in
                your browser.
              </p>
            </div>
            <p className="muted">
              {demo.drafts.filter((d) => d.kind === "certificate_request").length} certificate request ready
            </p>
          </div>
          <ApprovalQueue drafts={demo.drafts} />
        </section>

        <section className="section" id="deductors" aria-labelledby="deductors-title">
          <div className="section-head">
            <div>
              <h2 id="deductors-title">Deductor scorecards</h2>
              <p className="muted">One row per customer: what they billed, deducted, and what is proven against our PAN.</p>
            </div>
            <p className="muted">{demo.deductors.length} customers · sorted by recoverable amount</p>
          </div>
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Deductor scorecards, scroll horizontally if needed">
            <table className="data">
              <caption>Deductor scorecards as of {demo.asOf} · TANs are masked</caption>
              <thead>
                <tr>
                  <th scope="col">Deductor</th>
                  <th scope="col" className="num">Invoices</th>
                  <th scope="col" className="num">Billed</th>
                  <th scope="col" className="num">TDS deducted</th>
                  <th scope="col" className="num">TDS by law</th>
                  <th scope="col" className="num">Credit proven</th>
                  <th scope="col" className="num">Recoverable</th>
                  <th scope="col" className="num">Exceptions</th>
                  <th scope="col" className="num">Review</th>
                </tr>
              </thead>
              <tbody>
                {demo.deductors.map((d) => (
                  <tr key={d.id}>
                    <th scope="row">
                      {d.name}
                      <span className="cell-sub mono">{d.tanMasked}</span>
                    </th>
                    <td className="num">{d.invoices}</td>
                    <td className="num">{inr(d.billed)}</td>
                    <td className="num">{inr(d.tdsDeducted)}</td>
                    <td className="num">{inr(d.tdsByLaw)}</td>
                    <td className="num">{inr(d.tdsProven)}</td>
                    <td className="num">{inr(d.recoverable)}</td>
                    <td className="num">{d.exceptions}</td>
                    <td className="num">{d.reviewItems}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="section" id="quarters" aria-labelledby="quarters-title">
          <div className="section-head">
            <div>
              <h2 id="quarters-title">Quarter view: books vs statements</h2>
              <p className="muted">Two statements, two vocabularies. Jan–Mar 2026 is the 1961 Act; Apr–Sep 2026 is the 2025 Act.</p>
            </div>
          </div>
          <div className="stack">
            <div className="callout callout-warn">
              <p>
                <strong>Transition trap:</strong> {totalRegimeCount} invoices credited in March 2026 were paid and deducted in
                April 2026. Their TDS of {inr(totalRegimeAmount)} appears in Form 168 under 4-digit payment codes, while the income
                belongs to the 1961 Act year. NetGross flags the mismatch instead of forcing a match.
              </p>
            </div>
            <div className="table-scroll" tabIndex={0} role="region" aria-label="Quarter view table, scroll horizontally if needed">
              <table className="data">
                <caption>Books TDS (deducted on invoices dated in the quarter) vs live statement rows (correction duplicates excluded)</caption>
                <thead>
                  <tr>
                    <th scope="col">Quarter</th>
                    <th scope="col">Regime</th>
                    <th scope="col">Statement</th>
                    <th scope="col" className="num">Books TDS</th>
                    <th scope="col" className="num">Statement TDS</th>
                    <th scope="col" className="num">Deposited</th>
                    <th scope="col" className="num">Variance</th>
                    <th scope="col" className="num">Regime mismatch</th>
                  </tr>
                </thead>
                <tbody>
                  {demo.quarters.map((q) => (
                    <tr key={q.label}>
                      <th scope="row">
                        {q.label}
                        <span className="cell-sub mono">
                          {q.from} → {q.to}
                        </span>
                      </th>
                      <td>{q.act}</td>
                      <td>
                        {q.statement}
                        <span className="cell-sub">{q.statementRows} rows</span>
                      </td>
                      <td className="num">{inr(q.booksTds)}</td>
                      <td className="num">{inr(q.statementTds)}</td>
                      <td className="num">{inr(q.statementDeposited)}</td>
                      <td className="num">{inr(q.variance)}</td>
                      <td className="num">
                        {q.regimeMismatchCount > 0 ? (
                          <>
                            {q.regimeMismatchCount}
                            <span className="cell-sub">{inr(q.regimeMismatchAmount)}</span>
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
