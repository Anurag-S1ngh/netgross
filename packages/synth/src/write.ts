/**
 * Write a generated world to disk. The reconciler only ever gets `<dir>/world/`; the answer
 * key sits beside it in `<dir>/answer_key.json`.
 *
 *   <dir>/world/world.json             everything structured the merchant can see
 *   <dir>/world/certificates/*.pdf      Form 131 / 16A as rendered PDFs
 *   <dir>/world/emails/*.eml            remittance emails, raw
 *   <dir>/answer_key.json               ground truth (never read by the reconciler)
 */
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Generated } from "./generate.ts";
import { renderCertificatePdf } from "./render/certificate.ts";
import { makeRng } from "./rng.ts";

export const writeWorld = async (dir: string, g: Generated, opts: { pdfs?: boolean } = {}): Promise<void> => {
  await rm(dir, { recursive: true, force: true });
  const w = join(dir, "world");
  await mkdir(join(w, "certificates"), { recursive: true });
  await mkdir(join(w, "emails"), { recursive: true });
  await Bun.write(join(w, "world.json"), JSON.stringify(g.world, null, 1));
  await Bun.write(join(dir, "answer_key.json"), JSON.stringify(g.key, null, 1));
  for (const e of g.world.emails) {
    await Bun.write(join(w, "emails", `${e.id}.eml`), e.raw);
  }
  if (opts.pdfs !== false) {
    const rng = makeRng(g.world.seed);
    for (const c of g.world.certificates) {
      const bytes = await renderCertificatePdf(c, rng.fork(c.id));
      if (bytes.length > 0 && c.pdf) {
        await Bun.write(join(w, c.pdf), bytes);
      }
    }
  }
};
