/** Reading and checking secrets. Values must never be logged. */

export interface Env {
  HOUSEHOLD: DurableObjectNamespace<import("./household").Household>;
  // Undefined until they are added in the Cloudflare dashboard.
  BOT_TOKEN?: string;
  JOIN_CODE?: string;
  ADMIN_KEY?: string;
}

export interface Secrets {
  botToken: string;
  joinCode: string;
  adminKey: string;
}

/** Trims, because pasting on a phone often adds a space or a new line. */
export function readSecrets(env: Env): Secrets {
  return {
    botToken: env.BOT_TOKEN?.trim() ?? "",
    joinCode: env.JOIN_CODE?.trim() ?? "",
    adminKey: env.ADMIN_KEY?.trim() ?? "",
  };
}

export const MIN_ADMIN_KEY = 16;

/** Telegram allows 64 characters. Under 8 would be too easy to guess. */
export function isValidJoinCode(code: string): boolean {
  return /^[A-Za-z0-9]{8,64}$/.test(code);
}

/** Problems in plain words. Never includes the values. */
export function secretProblems(secrets: Secrets): string[] {
  const problems: string[] = [];
  if (!secrets.botToken) problems.push("BOT_TOKEN is missing.");
  if (!secrets.joinCode) problems.push("JOIN_CODE is missing.");
  else if (!isValidJoinCode(secrets.joinCode)) {
    problems.push("JOIN_CODE must be 8 to 64 characters, letters and numbers only.");
  }
  if (!secrets.adminKey) problems.push("ADMIN_KEY is missing.");
  else if (secrets.adminKey.length < MIN_ADMIN_KEY) {
    problems.push(`ADMIN_KEY must be at least ${MIN_ADMIN_KEY} characters.`);
  }
  return problems;
}

const encode = (text: string) => new TextEncoder().encode(text);

/** Compares without revealing, through timing, how much of the value matched. */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([
    crypto.subtle.digest("SHA-256", encode(a)),
    crypto.subtle.digest("SHA-256", encode(b)),
  ]);
  return crypto.subtle.timingSafeEqual(x, y);
}

/**
 * The value Telegram sends back in a header with every update. Derived from
 * the bot token, so there is no fourth secret to manage.
 */
export async function webhookSecret(botToken: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", encode(botToken), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encode("bhojanwati-webhook"));
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
