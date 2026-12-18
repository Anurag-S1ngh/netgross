import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { demo } from "@/lib/demo";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "NetGross — TDS reconciliation desk",
    template: "%s · NetGross",
  },
  description:
    "NetGross proves invoice by invoice that gross = cash received + TDS credit in 26AS / Form 168 + open balance. Synthetic demo, masked PANs.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <header className="site-header">
          <div className="wrap header-inner">
            <Link className="brand" href="/">
              <span className="brand-mark" aria-hidden="true">
                NG
              </span>
              <span className="brand-text">
                <span className="brand-name">NetGross</span>
                <span className="brand-sub">TDS reconciliation desk</span>
              </span>
            </Link>
            <nav className="site-nav" aria-label="Primary">
              <Link href="/#overview">Overview</Link>
              <Link href="/#exceptions">Exceptions</Link>
              <Link href="/#approvals">
                Approvals <span className="nav-pill">{demo.drafts.length}</span>
              </Link>
              <Link href="/#deductors">Deductors</Link>
              <Link href="/#quarters">Quarter view</Link>
              <Link href="/invoices">Invoices</Link>
            </nav>
          </div>
        </header>
        <main id="main" tabIndex={-1}>
          {children}
        </main>
        <footer className="site-footer">
          <div className="wrap footer-inner">
            <p>
              <strong>Synthetic demo.</strong> Every name, invoice, receipt, email and ID is fictional (seed 1). No real
              taxpayer data is present. PANs are masked in the UI, logs and agent responses.
            </p>
            <p className="footer-meta">
              Merchant: {demo.merchant.name} · PAN {demo.merchant.panMasked} · as of {demo.asOf} ·{" "}
              <a href="/netgross-pitch.mp4">5-minute pitch video</a>
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
