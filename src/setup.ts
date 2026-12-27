/** The /setup page: connects the bot to Telegram without a terminal. */
import { escapeHtml } from "./messages";
import { MIN_ADMIN_KEY, readSecrets, safeEqual, secretProblems, webhookSecret, type Env } from "./secrets";
import { TelegramClient } from "./telegram";

export const WEBHOOK_PATH = "/telegram";

const COMMANDS = {
  all_private_chats: [
    { command: "status", description: "See who is eating, and answer" },
    { command: "away", description: "Stop counting me until I'm back" },
    { command: "back", description: "I'm back, count me again" },
    { command: "help", description: "How this bot works" },
  ],
  all_group_chats: [
    { command: "status", description: "Show who is eating" },
    { command: "linkgroup", description: "Show the live count in this group" },
  ],
};

interface Step {
  name: string;
  /** Null if it worked. */
  problem: string | null;
}

export async function handleSetup(request: Request, env: Env): Promise<Response> {
  if (request.method === "GET") return page(form());
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, POST" } });
  }

  const secrets = readSecrets(env);
  if (secrets.adminKey.length < MIN_ADMIN_KEY) {
    return page(notice("ADMIN_KEY is missing or too short",
      `In Cloudflare, add a secret named ADMIN_KEY with at least ${MIN_ADMIN_KEY} characters. Then try again.`) + form(), 503);
  }
  const given = (await request.formData().catch(() => null))?.get("key");
  if (typeof given !== "string" || !(await safeEqual(given.trim(), secrets.adminKey))) {
    return page(notice("Wrong key", "That does not match ADMIN_KEY in Cloudflare.") + form(), 403);
  }

  const problems = secretProblems(secrets);
  if (problems.length > 0) {
    return page(notice("Fix these secrets in Cloudflare first", problems.join(" ")) + form(), 503);
  }

  const { steps, username } = await connect(new URL(request.url).origin, secrets.botToken, env);
  const worked = steps.every((s) => s.problem === null);
  const list = steps.map((s) =>
    `<li>${s.problem === null ? "✅" : "❌"} ${s.name}${s.problem ? `<br><small>${escapeHtml(s.problem)}</small>` : ""}</li>`);
  return page(
    `<h2>${worked ? "✅ Setup worked" : "❌ Setup did not finish"}</h2><ul>${list.join("")}</ul>` +
    (worked && username ? joinLink(username, secrets.joinCode) : form()),
    worked ? 200 : 502);
}

async function connect(origin: string, botToken: string, env: Env): Promise<{ steps: Step[]; username?: string }> {
  const telegram = new TelegramClient(botToken);
  const steps: Step[] = [];
  const run = async <T>(name: string, method: string, params?: Record<string, unknown>) => {
    const result = await telegram.call<T>(method, params);
    steps.push({ name, problem: result.ok ? null : result.description });
    return result.ok ? result.result : undefined;
  };

  const me = await run<{ username: string }>("Bot token works", "getMe");
  if (!me) return { steps };

  const url = origin + WEBHOOK_PATH;
  await run("Webhook registered", "setWebhook", {
    url,
    secret_token: await webhookSecret(botToken),
    allowed_updates: ["message", "callback_query"],
    max_connections: 5,
  });
  for (const [type, commands] of Object.entries(COMMANDS)) {
    await run(type === "all_private_chats" ? "Private commands added" : "Group commands added",
      "setMyCommands", { commands, scope: { type } });
  }
  const info = await telegram.call<{ url: string }>("getWebhookInfo");
  steps.push({
    name: "Telegram confirms the webhook",
    problem: !info.ok ? info.description : info.result.url === url ? null : "Telegram reports a different address.",
  });
  await env.HOUSEHOLD.getByName("home").setBotUsername(me.username);
  return { steps, username: me.username };
}

function joinLink(username: string, joinCode: string): string {
  const link = `https://t.me/${encodeURIComponent(username)}?start=${joinCode}`;
  return `<details><summary>Show the private join link</summary>
<p>Hide this in screenshots. Anyone with it can join.</p>
<p><a href="${link}">${link}</a></p></details>`;
}

function notice(title: string, text: string): string {
  return `<h2>❌ ${escapeHtml(title)}</h2><p>${escapeHtml(text)}</p>`;
}

function form(): string {
  return `<form method="post" action="/setup">
<label for="key">ADMIN_KEY</label>
<input id="key" name="key" type="password" autocomplete="off" autocapitalize="none" spellcheck="false" required>
<button>Connect to Telegram</button>
</form>
<p><small>Safe to run again at any time.</small></p>`;
}

function page(body: string, status = 200): Response {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Bhojanwati setup</title>
<style>
:root { color-scheme: light dark; }
body { font: 18px/1.5 system-ui, sans-serif; max-width: 30rem; margin: 0 auto; padding: 1.5rem 1rem; }
h1 { font-size: 1.5rem; } h2 { font-size: 1.2rem; }
ul { list-style: none; padding: 0; } li { margin: .6rem 0; }
label { display: block; font-weight: 600; margin-bottom: .4rem; }
input, button { font: inherit; width: 100%; box-sizing: border-box; padding: .8rem; border-radius: .5rem; }
input { border: 1px solid #888; margin-bottom: .8rem; }
button { border: 0; background: #b45309; color: #fff; font-weight: 600; }
summary { padding: .6rem 0; font-weight: 600; } a { overflow-wrap: anywhere; }
</style></head>
<body><h1>🍽 Bhojanwati setup</h1>${body}</body></html>`;
  return new Response(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    },
  });
}
