import { env as rawEnv } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { Bot } from "../src/bot";
import type { Env } from "../src/secrets";
import { Store } from "../src/store";
import type { Keyboard, Result, Telegram } from "../src/telegram";

export const env = rawEnv as unknown as Env;
export const JOIN_CODE = "TestJoinCode1";
export const GROUP = -1001;

/** Made-up people. */
export const ASHA = { id: 101, first_name: "Asha" };
export const RAVI = { id: 102, first_name: "Ravi" };
export const MEERA = { id: 103, first_name: "Meera" };
export const KABIR = { id: 104, first_name: "Kabir" };
export const STRANGER = { id: 999, first_name: "Stranger" };
export type Person = typeof ASHA;

/** Milliseconds for an India time such as "2026-01-31T08:00". */
export const ist = (local: string) => Date.parse(`${local}:00+05:30`);

export interface Shown {
  chat: number;
  id: number;
  text: string;
  buttons: Keyboard;
}

type Params = Record<string, unknown> & {
  chat_id: number; message_id: number; text: string;
  disable_notification?: boolean;
  reply_markup?: { inline_keyboard: Keyboard };
};

/** Behaves like Telegram's chats: keeps messages, and applies edits and deletes. */
export class FakeTelegram implements Telegram {
  calls: { method: string; params: Params }[] = [];
  chats: Shown[] = [];
  /** Return a failure to simulate one. */
  fail: (method: string, params: Params) => Extract<Result, { ok: false }> | undefined = () => undefined;
  private nextId = 1;

  async call<T>(method: string, raw: Record<string, unknown> = {}): Promise<Result<T>> {
    const params = raw as Params;
    this.calls.push({ method, params });
    const failure = this.fail(method, params);
    if (failure) return failure;
    const buttons = params.reply_markup?.inline_keyboard ?? [];
    const found = this.chats.find((m) => m.chat === params.chat_id && m.id === params.message_id);
    if (method === "sendMessage") {
      const id = this.nextId++;
      this.chats.push({ chat: params.chat_id, id, text: params.text, buttons });
      return { ok: true, result: { message_id: id } as T };
    }
    if (method === "editMessageText" || method === "deleteMessage") {
      if (!found) return { ok: false, code: 400, description: "Bad Request: message to edit not found" };
      if (method === "deleteMessage") this.chats.splice(this.chats.indexOf(found), 1);
      else Object.assign(found, { text: params.text, buttons });
    }
    return { ok: true, result: true as T };
  }

  in(chat: number): Shown[] {
    return this.chats.filter((m) => m.chat === chat);
  }

  last(chat: number): Shown {
    return this.in(chat).at(-1)!;
  }

  toasts(): string[] {
    return this.calls.filter((c) => c.method === "answerCallbackQuery").map((c) => c.params.text);
  }

  /** The bot's news messages in the group, without the live status. */
  news(chat: number): string[] {
    return this.in(chat).filter((m) => m.text.startsWith("<b>Update: ")).map((m) => m.text);
  }

  /** The live status message. */
  live(chat: number): Shown {
    return this.in(chat).filter((m) => /^<b>(Dinner|Breakfast \+ lunch) · /.test(m.text)).at(-1)!;
  }

  sentTo(chat: number): number {
    return this.calls.filter((c) => c.method === "sendMessage" && c.params.chat_id === chat).length;
  }
}

let households = 0;

/** A bot with a clock you can move, on a real SQLite-backed Durable Object. */
export class World {
  readonly tg = new FakeTelegram();
  private updateId = 1;
  constructor(readonly store: Store, readonly sql: SqlStorage, public now: number) {}

  /** A new Bot every time, as after a restart: all state must be in SQLite. */
  private get bot() { return new Bot(this.store, this.tg, JOIN_CODE); }

  async tick(local: string) {
    this.now = ist(local);
    await this.bot.tick(this.now);
  }

  /** Runs cron every five minutes, including both ends. */
  async run(from: string, to: string) {
    for (let t = ist(from); t <= ist(to); t += 5 * 60_000) {
      this.now = t;
      await this.bot.tick(t);
    }
  }

  async say(person: Person, text: string, chat = person.id, updateId = this.updateId++) {
    await this.bot.handle({
      update_id: updateId,
      message: {
        message_id: 5000 + updateId, from: person, text,
        chat: { id: chat, type: chat < 0 ? "supergroup" : "private" },
      },
    }, this.now);
  }

  async join(...people: Person[]) {
    for (const p of people) await this.say(p, `/start ${JOIN_CODE}`);
  }

  /** Presses the button whose text contains `label`, on a snapshot of a message. */
  async press(person: Person, message: Shown, label: string) {
    const button = message.buttons.flat().find((b) => b.text.includes(label));
    if (!button) throw new Error(`No "${label}" button`);
    await this.pressData(person, message, button.callback_data);
  }

  async pressData(person: Person, message: Shown, data: string) {
    await this.bot.handle({
      update_id: this.updateId++,
      callback_query: {
        id: "q", from: person, data,
        message: {
          message_id: message.id,
          chat: { id: message.chat, type: message.chat < 0 ? "supergroup" : "private" },
        },
      },
    }, this.now);
  }

  async migrate(from: number, to: number) {
    await this.bot.handle({
      update_id: this.updateId++,
      message: { message_id: 1, chat: { id: from, type: "group" }, from: ASHA, migrate_to_chat_id: to },
    }, this.now);
  }
}

export async function inWorld(local: string, test: (world: World) => Promise<void>): Promise<void> {
  const stub = env.HOUSEHOLD.getByName(`test-${households++}`);
  await runInDurableObject(stub, async (_instance, state) => {
    await test(new World(new Store(state.storage.sql), state.storage.sql, ist(local)));
  });
}

export const copy = (m: Shown): Shown => structuredClone(m);
export const labels = (m: Shown): string[] => m.buttons.flat().map((b) => b.text);
