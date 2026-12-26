import { readSecrets, safeEqual, webhookSecret, type Env } from "./secrets";
import { handleSetup, WEBHOOK_PATH } from "./setup";
import type { Update } from "./telegram";

export { Household } from "./household";

export default {
  async fetch(request, env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/setup") return handleSetup(request, env);
    if (pathname === WEBHOOK_PATH && request.method === "POST") return handleWebhook(request, env);
    if (pathname === "/") return new Response("Bhojanwati is running.");
    return new Response("Not found", { status: 404 });
  },

  async scheduled(controller, env): Promise<void> {
    // Never earlier than the planned time, so a run at 08:00 always sees 08:00.
    await env.HOUSEHOLD.getByName("home").tick(Math.max(controller.scheduledTime, Date.now()));
  },
} satisfies ExportedHandler<Env>;

async function handleWebhook(request: Request, env: Env): Promise<Response> {
  const { botToken } = readSecrets(env);
  const given = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!botToken || !(await safeEqual(given, await webhookSecret(botToken)))) {
    return new Response("Forbidden", { status: 403 });
  }
  await env.HOUSEHOLD.getByName("home").handleUpdate(await request.json<Update>());
  return new Response("ok");
}
