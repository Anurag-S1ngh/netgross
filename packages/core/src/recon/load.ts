/**
 * Load a world directory the way the merchant would see it: structured exports (invoices,
 * receipts, statements) from world.json, certificates ONLY by parsing the PDFs on disk.
 * The generator's structured certificate copy and the answer key are never read here.
 */
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { World } from "../world/types.ts";
import { parseCertificatePdf } from "./certificate-pdf.ts";
import type { Observed, ObservedEmail } from "./types.ts";

/** Headers up to the first blank line; From may be "Name <addr>". */
export const parseEml = (id: string, raw: string): ObservedEmail => {
  const head = raw.split(/\r?\n\r?\n/)[0] ?? "";
  const h = (name: string) => new RegExp(`^${name}:\\s*(.*)$`, "im").exec(head)?.[1]?.trim() ?? "";
  const from = h("From");
  return { id, from: (/<([^>]+)>/.exec(from)?.[1] ?? from).toLowerCase(), date: h("Date"), subject: h("Subject"), raw };
};

export const loadObserved = async (worldDir: string): Promise<Observed> => {
  const raw = (await Bun.file(join(worldDir, "world.json")).json()) as World;
  const { certificates: _structured, emails: _emails, ...rest } = raw;
  const certDir = join(worldDir, "certificates");
  const files = (await readdir(certDir).catch(() => [] as string[])).filter((f) => f.endsWith(".pdf")).sort();
  const certificates = await Promise.all(files.map(async (f) => parseCertificatePdf(new Uint8Array(await Bun.file(join(certDir, f)).arrayBuffer()))));
  const mailDir = join(worldDir, "emails");
  const mails = (await readdir(mailDir).catch(() => [] as string[])).filter((f) => f.endsWith(".eml")).sort();
  const emails = await Promise.all(mails.map(async (f) => parseEml(f.replace(/\.eml$/, ""), await Bun.file(join(mailDir, f)).text())));
  return { ...rest, certificates, emails };
};
