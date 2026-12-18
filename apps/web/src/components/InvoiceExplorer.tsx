"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { inr, NATURE_LABELS, STATUS_LABELS } from "@/lib/format";

export type InvoiceRow = {
  id: string;
  customerName: string;
  date: string;
  nature: string;
  status: string;
  gross: number;
  tdsProven: number;
  open: number;
  exceptionCount: number;
};

const STATUS_FILTERS = [
  { id: "all", label: "All", match: () => true },
  { id: "settled", label: "Settled", match: (r: InvoiceRow) => r.status === "settled" || r.status === "settled_with_exception" },
  { id: "partly_open", label: "Part-paid", match: (r: InvoiceRow) => r.status === "partly_open" },
  { id: "open", label: "Open", match: (r: InvoiceRow) => r.status === "open" },
];

const statusChip = (status: string) =>
  status === "settled" ? "chip-ok" : status === "settled_with_exception" ? "chip-warn" : status === "partly_open" ? "chip-info" : "chip-neutral";

export function InvoiceExplorer({ rows }: { rows: InvoiceRow[] }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [limit, setLimit] = useState(60);

  const filter = STATUS_FILTERS.find((f) => f.id === status) ?? STATUS_FILTERS[0]!;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(
      (r) =>
        filter.match(r) &&
        (q === "" || r.id.toLowerCase().includes(q) || r.customerName.toLowerCase().includes(q) || r.date.includes(q)),
    );
  }, [rows, query, filter]);
  const visible = filtered.slice(0, limit);

  return (
    <div>
      <div className="search-row">
        <div className="field">
          <label htmlFor="invoice-search">Search invoices or customers</label>
          <input
            id="invoice-search"
            type="search"
            placeholder="e.g. INV-2026-1043 or Meridian"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(60);
            }}
          />
        </div>
        <div className="filter-bar" role="group" aria-label="Filter invoices by status" style={{ margin: 0 }}>
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className="filter-btn"
              aria-pressed={status === f.id}
              onClick={() => {
                setStatus(f.id);
                setLimit(60);
              }}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>
      <p className="muted" aria-live="polite" style={{ marginBottom: 12 }}>
        Showing {visible.length} of {filtered.length} invoices ({rows.length} total)
      </p>
      <div className="table-scroll" tabIndex={0} role="region" aria-label="Invoice list, scroll horizontally if needed">
        <table className="data">
          <caption>Every invoice is proved as gross = cash received + TDS credit proven + open balance.</caption>
          <thead>
            <tr>
              <th scope="col">Invoice</th>
              <th scope="col">Customer</th>
              <th scope="col">Date</th>
              <th scope="col">Nature</th>
              <th scope="col">Status</th>
              <th scope="col" className="num">
                Gross
              </th>
              <th scope="col" className="num">
                TDS proven
              </th>
              <th scope="col" className="num">
                Open
              </th>
              <th scope="col" className="num">
                Exceptions
              </th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.id}>
                <th scope="row">
                  <Link href={`/invoices/${r.id}`}>{r.id}</Link>
                </th>
                <td>{r.customerName}</td>
                <td className="mono">{r.date}</td>
                <td>{NATURE_LABELS[r.nature] ?? r.nature}</td>
                <td>
                  <span className={`chip ${statusChip(r.status)}`}>{STATUS_LABELS[r.status] ?? r.status}</span>
                </td>
                <td className="num">{inr(r.gross)}</td>
                <td className="num">{inr(r.tdsProven)}</td>
                <td className="num">{inr(r.open)}</td>
                <td className="num">{r.exceptionCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {filtered.length === 0 && <p className="ex-empty" style={{ marginTop: 12 }}>No invoices match this search.</p>}
      {visible.length < filtered.length && (
        <button type="button" className="btn btn-secondary" style={{ marginTop: 12 }} onClick={() => setLimit((n) => n + 60)}>
          Show 60 more invoices
        </button>
      )}
    </div>
  );
}
