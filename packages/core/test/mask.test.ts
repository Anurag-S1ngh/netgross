import { describe, expect, test } from "bun:test";
import { maskPan, maskPansDeep, maskPansInText, maskTan } from "../src/mask.ts";

describe("masking", () => {
  test("maskPan keeps two characters at each end", () => {
    expect(maskPan("AAHCK4821M")).toBe("AA******1M");
    expect(maskPan("aaHCK4821M")).toBe("AA******1M");
    expect(maskPan("AAHCK4821M")).not.toContain("HCK482");
  });
  test("maskPansInText catches PANs inside GSTIN and sentences", () => {
    const s = "GSTIN 29AAHCK4821M1Z5, our PAN is AAHCK4821M (ours), customer PAN AABCA1122K.";
    const m = maskPansInText(s);
    expect(m).toBe("GSTIN 29AA******1M1Z5, our PAN is AA******1M (ours), customer PAN AA******2K.");
    expect(m).not.toMatch(/[A-Z]{5}[0-9]{4}[A-Z]/);
  });
  test("maskPansDeep masks nested strings without changing numbers or keys", () => {
    const v = { pan: "AAHCK4821M", nested: [{ why: "ours: AAHCK4821M", amount: 123 }] };
    expect(maskPansDeep(v)).toEqual({ pan: "AA******1M", nested: [{ why: "ours: AA******1M", amount: 123 }] });
  });
  test("maskTan keeps first two and last character", () => {
    expect(maskTan("MUMS12345K")).toBe("MU*******K");
    expect(maskTan("weird")).toBe("WEIRD");
  });
  test("a raw PAN never appears in masked text", () => {
    const text = "PAN AAHCK4821M and GSTIN 29AAHCK4821M1Z5";
    expect(maskPansDeep({ text }).text).not.toContain("AAHCK4821M");
  });
});
