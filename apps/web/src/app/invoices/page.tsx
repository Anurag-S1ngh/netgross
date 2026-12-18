import type { Metadata } from "next";
import { InvoiceExplorer, type InvoiceRow } from "@/components/InvoiceExplorer";
import { demo } from "@/lib/demo";

export const metadata: Metadata = { title: "Invoices" };

export default function InvoicesPage() {
  const rows: InvoiceRow[] = demo.invoices.map((i) => ({
    id: i.id,
    customerName: i.customerName,
    date: i.date,
    nature: i.nature,
    status: i.status,
    gross: i.gross,
    tdsProven: i.tdsProven,
    open: i.open,
    exceptionCount: i.exceptionIds.length,
  }));
  return (
    <div className="wrap">
      <div className="section">
        <div className="section-head">
          <div>
            <p className="eyebrow">Synthetic demo · {demo.invoices.length} invoices</p>
            <h1 style={{ fontSize: "clamp(2rem, 3.6vw, 2.8rem)" }}>Invoices</h1>
            <p className="lede" style={{ marginTop: 10 }}>
              Open any invoice to see its equation, TDS position, exceptions, drafts and full audit trail.
            </p>
          </div>
          <a className="btn btn-secondary" href="/#overview">
            Back to overview
          </a>
        </div>
        <InvoiceExplorer rows={rows} />
      </div>
    </div>
  );
}
