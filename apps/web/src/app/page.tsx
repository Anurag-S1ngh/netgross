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
  const recoverableCount = s.recoverableByType.reduce((n, t) => n + t.count, 0);

  return (
    <>
      <section className="hero-section" id="overview" aria-labelledby="overview-title">
        <div className="wrap">
          <div className="hero-copy">
            <p className="hero-kicker">
              The TDS reconciliation desk for Indian B2B merchants
              <span className="kicker-mark" aria-hidden="true">
                NG
              </span>
            </p>
            <h1 id="overview-title">
              Receipts never equal invoices.
              <br />
              <span className="muted-display">Every rupee is proved.</span>
            </h1>
            <p className="hero-lede">
              NetGross proves each invoice as cash received, plus TDS credit in old AIS / 26AS or Form 168, plus open
              balance — and turns every difference into an owned, review-first action.
            </p>
            <div className="hero-actions">
              <Link className="btn btn-primary" href="/?type=deducted_not_deposited#exceptions">
                Review recoverable now
              </Link>
              <Link className="btn btn-soft" href="#equation">
                <span className="play-dot" aria-hidden="true">
                  ↓
                </span>
                See the invoice equation
              </Link>
            </div>
          </div>

          <div
            className="hero-visual"
            role="img"
            aria-label="Warm sunset gradient with a white dot matrix: gross invoice equals cash received plus TDS credit proven plus open balance. Example: a ₹1,18,000 invoice, a ₹1,08,000 bank credit and ₹10,000 TDS in Form 168."
          >
            <div className="hero-visual-dots" aria-hidden="true" />
            <div className="hero-visual-noise" aria-hidden="true" />
            <div className="hero-chips" aria-hidden="true">
              <span className="hero-chip">Invoice ₹1,18,000</span>
              <span className="hero-chip">Bank credit ₹1,08,000</span>
              <span className="hero-chip is-accent">TDS ₹10,000 · Form 168</span>
            </div>
            <div className="hero-equation" aria-hidden="true">
              <span className="hero-eq-label">gross invoice</span>
              <span className="hero-eq-op">=</span>
              <span>cash received</span>
              <span className="hero-eq-op">+</span>
              <span>TDS credit proven</span>
              <span className="hero-eq-op">+</span>
              <span>open balance</span>
            </div>
          </div>
        </div>
      </section>

      <section className="section" id="equation" aria-labelledby="equation-title">
        <div className="wrap">
          <div className="editorial-split">
            <div className="editorial-split-main">
              <span className="pill-label">The invoice equation</span>
              <h2 id="equation-title">
                The bank sees cash. <span className="muted-display">NetGross sees the whole invoice.</span>
              </h2>
            </div>
            <div className="editorial-split-side">
              <p>
                Customers pay net of TDS, so a bank credit almost never equals an invoice. A March invoice paid in April can
                even land its income in the 1961 Act year and its TDS in Form 168 under a 2025-Act payment code.
              </p>
              <p>
                NetGross proves the equation to the paisa, flags the mismatch, and sends only what lacks proof to a person.
              </p>
            </div>
          </div>

          <div className="aurora-panel" aria-label="Reconciliation summary">
            <div className="glass-stat-grid">
              <article className="glass-stat">
                <p className="glass-label">Open gap</p>
                <p className="glass-value is-long">{inr(s.openGap)}</p>
                <p className="glass-note">
                  on {s.openInvoiceCount} open or part-paid invoices · {num(s.settledCount)} of {num(s.invoiceCount)} settled
                </p>
              </article>
              <article className="glass-stat">
                <p className="glass-label">Explained</p>
                <p className="glass-value is-long">{inr(s.explained)}</p>
                <p className="glass-note">cash matched + TDS credit proven in a statement</p>
              </article>
              <article className="glass-stat">
                <p className="glass-label">Recoverable</p>
                <p className="glass-value is-long">{inr(s.recoverable)}</p>
                <p className="glass-note">{recoverableCount} exceptions: short deduction, non-deposit, wrong PAN</p>
              </article>
              <article className="glass-stat">
                <p className="glass-label">Actions queued</p>
                <p className="glass-value is-tiny">{s.draftCount}</p>
                <p className="glass-note">
                  including {s.certificateRequestCount} certificate request · <Link href="#approvals">open approval queue</Link>
                </p>
              </article>
            </div>
            <p className="aurora-foot">
              Held-out proof · 95.2% invoices closed · 100% line precision · ₹0 wrongly cleared · 44/44 prompt injections
              resisted
            </p>
          </div>
        </div>
      </section>

      <div className="wrap">
        <section className="banner-strip" id="recoverable" aria-labelledby="recoverable-title">
          <div className="banner-main">
            <div className="banner-title-row">
              <h2 id="recoverable-title">Deducted, not deposited: {inr(notDeposited?.amount ?? 0)}</h2>
              <Link className="micro-pill" href="/?type=deducted_not_deposited#exceptions">
                {notDeposited?.count ?? 0} invoices
              </Link>
            </div>
            <p>
              Customers deducted TDS and claimed it, but it never appears in our 26AS or Form 168. Recoverable across TDS
              short-deducted, non-deposit and wrong PAN: <strong>{inr(s.recoverable)}</strong>.
            </p>
          </div>
          <div className="banner-actions">
            <Link className="btn btn-primary" href="/?type=deducted_not_deposited#exceptions">
              Review these {notDeposited?.count ?? 0} exceptions
            </Link>
            <Link className="btn btn-soft btn-small" href="#approvals">
              Approve certificate request
            </Link>
          </div>
        </section>
      </div>

      <section className="section section-tight" aria-labelledby="types-title">
        <div className="wrap">
          <div className="section-heading-center">
            <span className="pill-label">Recoverable now</span>
            <h2 id="types-title">
              Money already deducted. <span className="muted-display">Ready to recover.</span>
            </h2>
            <p>Three kinds of gap, each with an exact amount and an owner. Total recoverable {inr(s.recoverable)}.</p>
          </div>
          <div className="recover-grid">
            {s.recoverableByType.map((t) => (
              <article className={`recover-card ${t.type === "deducted_not_deposited" ? "is-target" : ""}`} key={t.type}>
                <div className="recover-top">
                  <span className="recover-label">{t.label}</span>
                  {t.type === "deducted_not_deposited" && <span className="chip chip-warn">Start here</span>}
                </div>
                <p className="recover-amount">{inr(t.amount)}</p>
                <p className="recover-meta">
                  {t.count} invoice{t.count === 1 ? "" : "s"} ·{" "}
                  <Link href={`/?type=${t.type}#exceptions`}>View {t.label} exceptions</Link>
                </p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="waterfall-title">
        <div className="wrap">
          <div className="section-heading-center">
            <span className="pill-label">The waterfall</span>
            <h2 id="waterfall-title">Where every rupee sits.</h2>
            <p>
              All {num(s.invoiceCount)} invoices, in integer paise: total invoiced = cash received + TDS credit proven +
              open balance.
            </p>
          </div>
          <div className="two-col waterfall-grid">
            <div className="surface-card">
              <Waterfall gross={s.totalInvoiced} cash={s.cashReceived} tdsProven={s.tdsProven} open={s.openGap} label="All invoices" />
            </div>
            <div className="surface-card surface-card-notes">
              <h3>What counts as explained</h3>
              <ul className="check-list">
                <li>
                  <span>
                    <strong>Cash received</strong> matched to a receipt by invoice reference, unique exact allocation, or a
                    verified email proposal.
                  </span>
                </li>
                <li>
                  <span>
                    <strong>TDS credit proven</strong> in old AIS / 26AS (Jan–Mar 2026) or Form 168 (Apr–Sep 2026), counted
                    once even when a correction filing repeats a row.
                  </span>
                </li>
                <li>
                  <span>
                    <strong>Open balance</strong> stays open until proof exists; recoverable is only the subset backed by a
                    detected exception.
                  </span>
                </li>
              </ul>
              <p className="surface-note">
                <strong>
                  {num(s.settledCount)} of {num(s.invoiceCount)}
                </strong>{" "}
                invoices are settled to the paisa. Every other invoice sits in the exception queue with its owner and evidence.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="section" id="exceptions" aria-labelledby="exceptions-title">
        <div className="wrap">
          <div className="section-heading-center">
            <span className="pill-label">Exception queue</span>
            <h2 id="exceptions-title">Every gap has an owner.</h2>
            <p>Grouped by who can fix it. Amounts are integer paise in the data, shown in rupees.</p>
          </div>
          <ExceptionExplorer key={typeParam ?? "all"} exceptions={demo.exceptions} initialType={typeParam} />
        </div>
      </section>

      <section className="section" id="approvals" aria-labelledby="approvals-title">
        <div className="wrap">
          <div className="section-heading-center">
            <span className="pill-label">Review-first</span>
            <h2 id="approvals-title">Nothing is sent without you.</h2>
            <p>
              Every follow-up is a draft. Approve or reject here; nothing leaves this demo. Approvals stay in your browser.
            </p>
          </div>
          <ApprovalQueue drafts={demo.drafts} />
        </div>
      </section>

      <section className="section" id="deductors" aria-labelledby="deductors-title">
        <div className="wrap">
          <div className="section-heading-center">
            <span className="pill-label">Deductor scorecards</span>
            <h2 id="deductors-title">
              The story, <span className="muted-display">deductor by deductor.</span>
            </h2>
            <p>
              What each customer billed, deducted, and what is proven against our PAN. {demo.deductors.length} customers,
              sorted by recoverable amount.
            </p>
          </div>
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Deductor scorecards, scroll horizontally if needed">
            <table className="data deductors-table">
              <caption>Deductor scorecards as of {demo.asOf} · TANs are masked</caption>
              <thead>
                <tr>
                  <th scope="col">Deductor</th>
                  <th scope="col" className="num">
                    Invoices
                  </th>
                  <th scope="col" className="num">
                    Billed
                  </th>
                  <th scope="col" className="num">
                    TDS deducted
                  </th>
                  <th scope="col" className="num">
                    TDS by law
                  </th>
                  <th scope="col" className="num">
                    Credit proven
                  </th>
                  <th scope="col" className="num">
                    Recoverable
                  </th>
                  <th scope="col" className="num">
                    Exceptions
                  </th>
                  <th scope="col" className="num">
                    Review
                  </th>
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
        </div>
      </section>

      <section className="section" id="quarters" aria-labelledby="quarters-title">
        <div className="wrap">
          <div className="section-heading-center">
            <span className="pill-label">Quarter view</span>
            <h2 id="quarters-title">
              Two Acts. <span className="muted-display">Two statements.</span>
            </h2>
            <p>
              Jan–Mar 2026 sits under the 1961 Act in old AIS / 26AS. Apr–Sep 2026 sits under the 2025 Act in Form 168 with
              four-digit payment codes.
            </p>
          </div>
          <div className="stack">
            <div className="callout-warm">
              <p>
                <strong>Transition trap:</strong> {totalRegimeCount} invoices credited in March 2026 were paid and deducted in
                April 2026. Their TDS of {inr(totalRegimeAmount)} appears in Form 168 under 4-digit payment codes, while the
                income belongs to the 1961 Act year. NetGross flags the mismatch instead of forcing a match.
              </p>
            </div>
            <div className="table-scroll" tabIndex={0} role="region" aria-label="Quarter view table, scroll horizontally if needed">
              <table className="data">
                <caption>
                  Books TDS (deducted on invoices dated in the quarter) vs live statement rows (correction duplicates excluded)
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Quarter</th>
                    <th scope="col">Regime</th>
                    <th scope="col">Statement</th>
                    <th scope="col" className="num">
                      Books TDS
                    </th>
                    <th scope="col" className="num">
                      Statement TDS
                    </th>
                    <th scope="col" className="num">
                      Deposited
                    </th>
                    <th scope="col" className="num">
                      Variance
                    </th>
                    <th scope="col" className="num">
                      Regime mismatch
                    </th>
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
        </div>
      </section>
    </>
  );
}
