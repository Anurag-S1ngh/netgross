#!/usr/bin/env bun
/**
 * NetGross MCP demo — entry point: `bun scripts/mcp-demo.ts`.
 *
 * The stdio MCP client (SDK `Client` + `StdioClientTransport`) lives in
 * `packages/mcp/src/demo.ts` so its `@modelcontextprotocol/sdk` imports resolve from
 * `packages/mcp/node_modules`, the workspace that declares the dependency. Root
 * `scripts/` has no SDK installed (and the root package.json is intentionally untouched),
 * so this file only delegates to that module.
 */
import { runDemo } from "../packages/mcp/src/demo.ts";

try {
  await runDemo();
} catch (err) {
  console.error(`[mcp-demo] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
