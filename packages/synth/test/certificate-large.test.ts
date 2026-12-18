import { expect, test } from "bun:test";
import { parseCertificatePdf } from "../../core/src/recon/certificate-pdf.ts";
import type { TdsCertificate } from "../../core/src/world/types.ts";
import { renderCertificatePdf } from "../src/render/certificate.ts";
import { makeRng } from "../src/rng.ts";

test("certificate with 110 lines keeps 3-digit serials readable and round-trips", async () => {
  const lines = Array.from({ length: 110 }, (_, i) => ({
    date: `2026-06-${String((i % 28) + 1).padStart(2, "0")}`,
    amountPaid: 50_000_00 + i * 1_000_00,
    tds: 5_000_00 + i * 100_00,
    sectionOrCode: "1027",
    challanSerial: String(10000 + i),
    bsrCode: "0001234",
  }));
  const cert: TdsCertificate = {
    id: "CERT-STRESS",
    form: "131",
    certificateNo: "TEST-0110",
    deductor: { name: "Acme Industries Private Limited", tan: "MUMS12345K", pan: "AABCA1234K", address: "1 Test Road, Mumbai" },
    deducteePan: "AAHCK4821M",
    deducteeName: "KESAR ANALYTICS PVT LTD",
    quarter: "Q1 TY2026-27",
    periodFrom: "2026-04-01",
    periodTo: "2026-06-30",
    issuedOn: "2026-08-10",
    lines,
    totalTds: lines.reduce((s, l) => s + l.tds, 0),
    pdf: null,
  };
  const parsed = await parseCertificatePdf(await renderCertificatePdf(cert, makeRng(1)));
  expect(parsed.warnings).toEqual([]);
  expect(parsed.lines.length).toBe(110);
  expect(parsed.totalTds).toBe(cert.totalTds);
  expect(parsed.lines[0]).toMatchObject({ date: lines[0]?.date as string, tds: lines[0]?.tds as number, amountPaid: lines[0]?.amountPaid as number });
  expect(parsed.lines[109]).toMatchObject({ date: lines[109]?.date as string, tds: lines[109]?.tds as number, amountPaid: lines[109]?.amountPaid as number });
  expect(parsed.lines.every((l, i) => l.tds === lines[i]?.tds && l.amountPaid === lines[i]?.amountPaid && l.date === lines[i]?.date)).toBe(true);
});
