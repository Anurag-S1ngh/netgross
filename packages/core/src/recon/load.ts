/**
 * Load a world directory the way the merchant would see it: structured exports (invoices,
 * receipts, statements) from world.json, certificates ONLY by parsing the PDFs on disk.
 * The generator's structured certificate copy and the answer key are never read here.
 */
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { World } from "../world/types.ts";
import { parseCertificatePdf } from "./certificate-pdf.ts";
import type { Observed } from "./types.ts";

export const loadObserved = async (worldDir: string): Promise<Observed> => {
  const raw = (await Bun.file(join(worldDir, "world.json")).json()) as World;
  const { certificates: _structured, emails: _emails, ...rest } = raw;
  const certDir = join(worldDir, "certificates");
  const files = (await readdir(certDir).catch(() => [] as string[])).filter((f) => f.endsWith(".pdf")).sort();
  const certificates = await Promise.all(files.map(async (f) => parseCertificatePdf(new Uint8Array(await Bun.file(join(certDir, f)).arrayBuffer()))));
  return { ...rest, certificates };
};
