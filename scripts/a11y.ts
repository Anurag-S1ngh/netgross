/**
 * Accessibility + gate check for the review desk (runs against a local production server).
 *
 *   BASE_URL=https://netgross-anuragsingh2313-gmailcoms-projects.vercel.app \
 *     A11Y_EMAIL=... A11Y_PASSWORD=... bun scripts/a11y.ts
 *
 * The desk is protected by WorkOS AuthKit; the script signs in once through the hosted page and
 * reuses the sealed session cookie (storageState) for every page/viewport check.
 *
 * Checks:
 *  - axe-core 0 violations on the home, filtered exception queue, invoice list and an invoice audit page
 *  - a keyboard-only path from landing to approving the certificate request (no mouse), with focus visible
 *  - the "deducted, not deposited" amount and its filtered exceptions are reachable from the landing page
 *  - mobile viewport (390px) has no horizontal page overflow
 *  - no unmasked PAN appears in rendered text
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { type BrowserContext, chromium, type Page } from "playwright-core";

const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const ROOT = join(import.meta.dir, "..");
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3217";
const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const demo = JSON.parse(readFileSync(join(ROOT, "apps/web/src/data/demo.json"), "utf8")) as {
  invoices: { id: string; exceptionIds: string[]; draftIds: string[]; audit: unknown[] }[];
};

const richInvoice = [...demo.invoices].sort(
  (a, b) => b.exceptionIds.length + b.draftIds.length + b.audit.length - (a.exceptionIds.length + a.draftIds.length + a.audit.length),
)[0] as { id: string };
const PAGES = [
  { name: "Home / overview", path: "/" },
  { name: "Exceptions filtered: deducted, not deposited", path: "/?type=deducted_not_deposited" },
  { name: "Invoice list", path: "/invoices" },
  { name: "Invoice audit trail", path: `/invoices/${richInvoice.id}` },
];

const PAN_RE = /[A-Z]{5}[0-9]{4}[A-Z]/;

type AxeResult = { violations: { id: string; impact?: string; help: string; nodes: { target: string[]; failureSummary?: string }[] }[] };

const runAxe = async (page: Page): Promise<AxeResult["violations"]> => {
  await page.addScriptTag({ content: axeSource });
  const res = (await page.evaluate(async () => {
    // @ts-expect-error injected global
    return await window.axe.run(document, { resultTypes: ["violations"] });
  })) as AxeResult;
  return res.violations;
};

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const failures: string[] = [];
const axeSummary: string[] = [];
const lines: string[] = [];

// Authenticate once through WorkOS AuthKit hosted sign-in; reuse the session cookie afterwards.
const authEmail = process.env.A11Y_EMAIL;
const authPassword = process.env.A11Y_PASSWORD;
if (!(authEmail && authPassword)) {
  throw new Error("A11Y_EMAIL and A11Y_PASSWORD are required: the review desk is protected by WorkOS AuthKit.");
}
let storageState: Awaited<ReturnType<BrowserContext["storageState"]>>;
{
  const loginContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const loginPage = await loginContext.newPage();
  await loginPage.goto(`${BASE}/`, { waitUntil: "load" });
  if (/authkit\.app|workos\.com/.test(loginPage.url())) {
    await loginPage.locator('input[type="email"]').first().fill(authEmail);
    await loginPage.getByRole("button", { name: /Continue with email/i }).click();
    await loginPage.waitForURL(/\/password/, { timeout: 30000 });
    await loginPage.locator('input[type="password"]').fill(authPassword);
    await loginPage.getByRole("button", { name: /^Sign in$/ }).click();
  }
  await loginPage.waitForURL((u) => u.origin === new URL(BASE).origin, { timeout: 30000 });
  await loginPage.waitForSelector("h1");
  storageState = await loginContext.storageState();
  await loginContext.close();
  lines.push("Signed in through WorkOS AuthKit hosted page; session cookie stored httpOnly");
}
const newContext = (viewport: { width: number; height: number }) => browser.newContext({ viewport, storageState });

try {
  /* axe on each page (fresh context each time) */
  for (const p of PAGES) {
    const context = await newContext({ width: 1280, height: 900 });
    const page = await context.newPage();
    await page.goto(`${BASE}${p.path}`, { waitUntil: "load" });
    await page.waitForSelector("h1");
    const visibleText = await page.evaluate(() => document.body.innerText);
    if (PAN_RE.test(visibleText)) {
      failures.push(`${p.name}: unmasked PAN-like text visible on page`);
    }
    const violations = await runAxe(page);
    axeSummary.push(`| ${p.name} | ${violations.length} |`);
    lines.push(`${p.name} (${p.path}): axe violations = ${violations.length}`);
    for (const v of violations) {
      failures.push(`${p.name}: axe ${v.id} (${v.impact}) ${v.help} on ${v.nodes.map((n) => n.target.join(" ")).join("; ")}`);
      lines.push(`  - ${v.id} [${v.impact}] ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(", ")}`);
    }
    await context.close();
  }

  /* mobile overflow check */
  for (const p of PAGES) {
    const context = await newContext({ width: 390, height: 844 });
    const page = await context.newPage();
    await page.goto(`${BASE}${p.path}`, { waitUntil: "load" });
    await page.waitForSelector("h1");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    lines.push(`Mobile 390px · ${p.name}: horizontal overflow = ${overflow}px`);
    if (overflow > 1) {
      failures.push(`Mobile overflow on ${p.name}: ${overflow}px`);
    }
    await context.close();
  }

  /* landing gate + keyboard-only approval flow */
  const context = await newContext({ width: 1280, height: 900 });
  const page = await context.newPage();
  await page.goto(`${BASE}/`, { waitUntil: "load" });
  await page.waitForSelector("h1");
  const bodyText = await page.evaluate(() => document.body.innerText);
  lines.push(`Signed-in user email shown in header: ${bodyText.includes(authEmail)}`);
  if (!bodyText.includes(authEmail)) {
    failures.push("Signed-in user email is not shown in the header");
  }
  for (const needle of ["Deducted, not deposited", "₹1,20,295.00", "Approve", "Certificate request"]) {
    if (!bodyText.includes(needle)) {
      failures.push(`Landing page is missing expected text: ${needle}`);
    }
  }
  lines.push(`Landing contains "Deducted, not deposited" and "₹1,20,295.00": ${bodyText.includes("Deducted, not deposited") && bodyText.includes("₹1,20,295.00")}`);

  // filtered queue link from the hero
  await page.getByRole("link", { name: /Review these 19 exceptions/i }).click();
  await page.waitForURL(/type=deducted_not_deposited/);
  await page.waitForFunction(() => document.body.innerText.includes("Showing 19 of 129 exceptions"));
  const shown = await page.locator(".ex-row").count();
  lines.push(`Hero link → filtered exception queue: ${shown} exception rows shown (expected 19)`);
  if (shown !== 19) {
    failures.push(`Filtered exception queue shows ${shown} rows, expected 19`);
  }

  // keyboard-only approval: fresh page, Tab until the certificate-request Approve button is focused
  await page.goto(`${BASE}/`, { waitUntil: "load" });
  await page.waitForSelector("h1");
  let focusFound = false;
  let focusOutline = "";
  let tabs = 0;
  for (let i = 0; i < 160; i++) {
    await page.keyboard.press("Tab");
    tabs += 1;
    const info = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      const cs = el ? getComputedStyle(el) : null;
      return {
        label: el?.getAttribute("aria-label") ?? "",
        outlineStyle: cs?.outlineStyle ?? "",
        outlineWidth: cs?.outlineWidth ?? "",
      };
    });
    if (/^Approve Certificate request/i.test(info.label)) {
      focusFound = true;
      focusOutline = `${info.outlineStyle} ${info.outlineWidth}`;
      break;
    }
  }
  if (!focusFound) {
    failures.push("Keyboard-only traversal never reached the certificate-request Approve button");
    lines.push(`Keyboard-only approval: FAILED to reach Approve in 160 Tabs`);
  } else {
    if (focusOutline.includes("none") || focusOutline.startsWith("0px")) {
      failures.push(`Focused Approve button has no visible outline (${focusOutline})`);
    }
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.body.innerText.includes("Approved — nothing sent"));
    const after = await page.evaluate(() => document.body.innerText);
    const live = await page.locator('[role="status"]').innerText();
    const stored = await page.evaluate(() => window.localStorage.getItem("netgross.demo.approvals.v1"));
    const approvedOk = after.includes("Approved — nothing sent") && live.includes("nothing has been sent") && Boolean(stored && stored.includes("approved"));
    lines.push(
      `Keyboard-only approval: reached Approve after ${tabs} Tabs (focus outline: ${focusOutline}), approved certificate request = ${approvedOk}, persisted = ${Boolean(stored)}`,
    );
    if (!approvedOk) {
      failures.push("Keyboard-only approval did not record or announce the approval");
    }
    // persists across reload
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => document.body.innerText.includes("Approved — nothing sent"));
    lines.push("Approval persists after reload: true");
  }
  await context.close();
} finally {
  await browser.close();
}

const md = `# Accessibility and gate check

Checked with axe-core against the production build (\`bun run --cwd apps/web start\`, base ${BASE}).

| Page | axe violations |
|---|---|
${axeSummary.join("\n")}

## Gate flow (synthetic demo)

${lines.map((l) => `- ${l}`).join("\n")}

## Result

**${failures.length === 0 ? "PASS" : "FAIL"}**${failures.length ? `\n\n${failures.map((f) => `- ${f}`).join("\n")}` : ""}
`;
writeFileSync(join(ROOT, "docs", "a11y.md"), md);
console.log(lines.join("\n"));
if (failures.length) {
  console.error("\nFAILURES:");
  for (const f of failures) console.error(` - ${f}`);
  process.exit(1);
}
console.log("\nA11Y + GATE: PASS");
