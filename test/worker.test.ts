/** The real Worker and Durable Object, with only api.telegram.org mocked. */
import { createExecutionContext, createScheduledController, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { secretProblems, webhookSecret, type Env } from "../src/secrets";
import { ASHA, env, JOIN_CODE } from "./helpers";

const ORIGIN = "https://bhojanwati.example.com";
const KEY = "test-admin-key-123456";
let calls: { method: string; body: Record<string, unknown> }[];
let telegram: (method: string) => unknown;
let logs: string[];

beforeEach(() => {
  calls = [];
  logs = [];
  telegram = (method) =>
    method === "getMe" ? { username: "example_bot" }
    : method === "getWebhookInfo" ? { url: `${ORIGIN}/telegram` }
    : { message_id: 1 };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    expect(url).toMatch(/^https:\/\/api\.telegram\.org\/bottest-token\//);
    const method = url.split("/").at(-1)!;
    calls.push({ method, body: JSON.parse(String(init?.body)) });
    const result = telegram(method);
    return result instanceof Error
      ? Response.json({ ok: false, error_code: 401, description: result.message }, { status: 401 })
      : Response.json({ ok: true, result });
  });
  for (const level of ["log", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...args) => void logs.push(args.join(" ")));
  }
});
afterEach(() => vi.restoreAllMocks());

async function request(path: string, init?: RequestInit, using: Env = env): Promise<Response> {
  const ctx = createExecutionContext();
  const req = new Request(ORIGIN + path, init) as Parameters<typeof worker.fetch>[0];
  const response = await worker.fetch(req, using);
  await waitOnExecutionContext(ctx);
  return response;
}

const setup = (key: string, using?: Env) =>
  request("/setup", { method: "POST", body: new URLSearchParams({ key }) }, using);

const update = (secret: string | null, id = 1) => request("/telegram", {
  method: "POST",
  headers: secret === null ? {} : { "x-telegram-bot-api-secret-token": secret },
  body: JSON.stringify({
    update_id: id,
    message: { message_id: 1, from: ASHA, chat: { id: ASHA.id, type: "private" }, text: `/start ${JOIN_CODE}` },
  }),
});

describe("webhook", () => {
  it("rejects a missing or wrong secret header", async () => {
    expect((await update(null)).status).toBe(403);
    expect((await update("wrong")).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it("accepts Telegram's secret header", async () => {
    expect((await update(await webhookSecret("test-token"))).status).toBe(200);
    expect(calls.map((c) => c.method)).toEqual(["sendMessage", "sendMessage"]);
  });

  it("rejects everything while BOT_TOKEN is missing", async () => {
    const response = await request("/telegram", { method: "POST", body: "{}" }, { ...env, BOT_TOKEN: undefined });
    expect(response.status).toBe(403);
  });
});

describe("/setup", () => {
  it("shows a form that posts the key, so it is never in a URL", async () => {
    const response = await request("/setup");
    const html = await response.text();
    expect(html).toContain('<form method="post" action="/setup">');
    expect(html).toContain('type="password"');
    expect(html).toContain("width=device-width");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("does nothing with a wrong key", async () => {
    const response = await setup("wrong");
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain(JOIN_CODE);
    expect(calls).toEqual([]);
  });

  it("registers the webhook and commands, then reports success", async () => {
    const response = await setup(` ${KEY}\n`);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain("Setup worked");
    expect(html).toContain(`https://t.me/example_bot?start=${JOIN_CODE}`);
    expect(html).not.toContain(KEY);
    expect(html).not.toContain("test-token");
    expect(calls.map((c) => c.method)).toEqual(
      ["getMe", "setWebhook", "setMyCommands", "setMyCommands", "getWebhookInfo"]);
    expect(calls[1]!.body).toMatchObject({
      url: `${ORIGIN}/telegram`,
      secret_token: await webhookSecret("test-token"),
      allowed_updates: ["message", "callback_query"],
    });
  });

  it("shows Telegram's reason if it fails, and logs no secrets", async () => {
    telegram = () => new Error("Unauthorized");
    const response = await setup(KEY);
    expect(response.status).toBe(502);
    expect(await response.text()).toContain("Unauthorized");
    expect(logs.join("\n")).toContain("getMe failed: 401");
    expect(logs.join("\n")).not.toMatch(/test-token|TestJoinCode1|test-admin-key/);
  });

  it("refuses to run with a missing or short ADMIN_KEY", async () => {
    expect((await setup("", { ...env, ADMIN_KEY: undefined })).status).toBe(503);
    expect((await setup("short", { ...env, ADMIN_KEY: "short" })).status).toBe(503);
  });

  it("explains a bad JOIN_CODE", () => {
    const problems = (joinCode: string) => secretProblems({ botToken: "t", adminKey: KEY, joinCode });
    expect(problems("Good1234")).toEqual([]);
    for (const bad of ["", "short", "has space 1", "has-dash-1", "x".repeat(65)]) {
      expect(problems(bad)).toHaveLength(1);
    }
  });
});

it("cron reaches the bot", async () => {
  await expect(worker.scheduled(
    createScheduledController({ scheduledTime: Date.now(), cron: "*/5 * * * *" }) as ScheduledController, env,
  )).resolves.toBeUndefined();
});
