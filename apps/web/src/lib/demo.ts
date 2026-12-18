import raw from "../data/demo.json";
import type { DemoData } from "./types";

/** The committed masked snapshot (built by `bun run build:demo`; no full PANs, no answer key). */
export const demo = raw as unknown as DemoData;

export const invoiceById = new Map(demo.invoices.map((i) => [i.id, i]));
export const exceptionById = new Map(demo.exceptions.map((e) => [e.id, e]));
export const draftById = new Map(demo.drafts.map((d) => [d.id, d]));
