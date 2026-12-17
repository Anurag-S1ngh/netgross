/**
 * Minimal client for an OpenAI-compatible chat endpoint (OpenCode Go by default).
 *
 * - Structured JSON output via a JSON schema; temperature 0.
 * - Every answer is cached on disk by sha256(model, messages, schema), and the cache is
 *   committed, so evaluations replay offline and give identical numbers.
 * - 429/5xx back off and retry; bad JSON or timeouts retry once; then LlmError, so the
 *   caller sends the item to a human instead of guessing.
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

export type ChatMessage = { role: "system" | "user"; content: string };

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type AgentMessage =
  | ChatMessage
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[]; reasoning_content?: string }
  | { role: "tool"; tool_call_id: string; content: string };
export type ToolSpec = { type: "function"; function: { name: string; description: string; parameters: object } };
export type AssistantTurn = { content: string | null; tool_calls: ToolCall[]; reasoning_content?: string };
export type LlmUsage = { requests: number; cached: number; failures: number; promptTokens: number; completionTokens: number };
export type JsonResult<T> = { value: T; cached: boolean; key: string };

export type LlmClient = {
  model: string;
  usage: LlmUsage;
  json: <T>(messages: ChatMessage[], schemaName: string, schema: object, opts?: { effort?: "low" | "medium" | "high"; salt?: string }) => Promise<JsonResult<T>>;
  /** One tool-calling turn (cached by the full conversation so far). */
  chat: (messages: AgentMessage[], tools: ToolSpec[], opts?: { effort?: "low" | "medium" | "high"; session?: string }) => Promise<{ turn: AssistantTurn; cached: boolean }>;
};

export class LlmError extends Error {}

export type LlmOptions = { offline?: boolean; simulateOutage?: boolean; cacheDir?: string };

const ROOT = join(import.meta.dir, "..", "..", "..", "..");
const TIMEOUT_MS = 90_000;
const MAX_ATTEMPTS = 6;

const sha = (s: string): string => new Bun.CryptoHasher("sha256").update(s).digest("hex").slice(0, 32);

const stripFences = (s: string): string => s.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");

export const makeLlm = (opts: LlmOptions = {}): LlmClient | null => {
  const apiKey = Bun.env.LLM_API_KEY || Bun.env.OPENCODE_API_KEY;
  const baseUrl = (Bun.env.LLM_BASE_URL || "https://opencode.ai/inference/go/openai/v1").replace(/\/$/, "");
  const model = Bun.env.LLM_MODEL || "deepseek-v4.1-flash";
  if (!(apiKey || opts.offline)) {
    return null;
  }
  const cacheDir = opts.cacheDir ?? join(ROOT, "cache", "llm");
  const usage: LlmUsage = { requests: 0, cached: 0, failures: 0, promptTokens: 0, completionTokens: 0 };

  const post = async (body: object, session: string) => {
    if (opts.simulateOutage) {
      throw new LlmError("simulated provider outage (HTTP 503)");
    }
    if (opts.offline) {
      throw new LlmError("offline and no cached answer");
    }
    usage.requests += 1;
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "User-Agent": "netgross/0.1",
        "x-opencode-session": session,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new LlmError(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    const data = (await res.json()) as { choices?: { message?: { content?: string | null; tool_calls?: ToolCall[]; reasoning_content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
    usage.promptTokens += data.usage?.prompt_tokens ?? 0;
    usage.completionTokens += data.usage?.completion_tokens ?? 0;
    return data.choices?.[0]?.message ?? null;
  };

  const call = async (body: object, session: string): Promise<string> => {
    const content = (await post(body, session))?.content;
    if (!content) {
      throw new LlmError("empty completion");
    }
    return content;
  };

  const json = async <T>(messages: ChatMessage[], schemaName: string, schema: object, o: { effort?: "low" | "medium" | "high"; salt?: string } = {}): Promise<JsonResult<T>> => {
    const effort = o.effort ?? "low";
    const key = sha(JSON.stringify({ model, effort, messages, schema, salt: o.salt ?? "" }));
    const file = Bun.file(join(cacheDir, `${key}.json`));
    if (!opts.simulateOutage && (await file.exists())) {
      usage.cached += 1;
      return { value: (await file.json()) as T, cached: true, key };
    }
    const body = {
      model,
      temperature: 0,
      max_tokens: 8000,
      reasoning_effort: effort,
      messages,
      response_format: { type: "json_schema", json_schema: { name: schemaName, strict: true, schema } },
    };
    let last: unknown;
    let hardFailures = 0;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      try {
        const value = JSON.parse(stripFences(await call(body, key))) as T;
        await mkdir(cacheDir, { recursive: true });
        await Bun.write(file, JSON.stringify(value, null, 2));
        return { value, cached: false, key };
      } catch (err) {
        last = err;
        if (opts.simulateOutage || opts.offline) {
          break;
        }
        const transient = err instanceof LlmError && /HTTP (429|5\d\d)/.test(err.message);
        if (!transient && ++hardFailures >= 2) {
          break;
        }
        await Bun.sleep(Math.min(30_000, 1500 * 2 ** attempt) + Math.random() * 400);
      }
    }
    usage.failures += 1;
    throw new LlmError(last instanceof Error ? last.message : String(last));
  };

  const chat: LlmClient["chat"] = async (messages, tools, o = {}) => {
    const effort = o.effort ?? "low";
    const key = sha(JSON.stringify({ model, effort, messages, tools, kind: "chat" }));
    const file = Bun.file(join(cacheDir, `${key}.json`));
    if (!opts.simulateOutage && (await file.exists())) {
      usage.cached += 1;
      return { turn: (await file.json()) as AssistantTurn, cached: true };
    }
    const body = { model, temperature: 0, max_tokens: 4000, reasoning_effort: effort, messages, tools, tool_choice: "auto" };
    let last: unknown;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      try {
        const m = await post(body, o.session ?? key);
        if (!m) {
          throw new LlmError("empty completion");
        }
        const turn: AssistantTurn = { content: m.content ?? null, tool_calls: m.tool_calls ?? [], ...(m.reasoning_content ? { reasoning_content: m.reasoning_content } : {}) };
        await mkdir(cacheDir, { recursive: true });
        await Bun.write(file, JSON.stringify(turn, null, 2));
        return { turn, cached: false };
      } catch (err) {
        last = err;
        if (opts.simulateOutage || opts.offline) {
          break;
        }
        const transient = err instanceof LlmError && /HTTP (429|5\d\d)|empty/.test(err.message);
        if (!transient && attempt >= 1) {
          break;
        }
        await Bun.sleep(Math.min(30_000, 1500 * 2 ** attempt) + Math.random() * 400);
      }
    }
    usage.failures += 1;
    throw new LlmError(last instanceof Error ? last.message : String(last));
  };

  return { model, usage, json, chat };
};

/** Run async jobs with fixed concurrency, preserving order. */
export const pool = async <T, R>(items: readonly T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> => {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i] as T, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, worker));
  return out;
};
