import type { Metadata } from "next";
import Link from "next/link";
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
    <div className="wrap page-head">
      <span className="pill-label">Synthetic demo · {demo.invoices.length} invoices</span>
      <h1>Invoices</h1>
      <p className="page-lede">
        Open any invoice to see its equation, TDS position, exceptions, drafts and full audit trail.
      </p>
      <Link className="btn btn-soft btn-small" href="/#overview">
        Back to overview
      </Link>
      <InvoiceExplorer rows={rows} />
    </div>
  );
}
