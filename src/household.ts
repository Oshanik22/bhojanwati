import { DurableObject } from "cloudflare:workers";
import { Bot } from "./bot";
import { readSecrets, type Env } from "./secrets";
import { Store } from "./store";
import { TelegramClient, type Update } from "./telegram";

/** The one object that holds a household's data and runs its bot. */
export class Household extends DurableObject<Env> {
  private readonly store: Store;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new Store(ctx.storage.sql);
  }

  async tick(now: number): Promise<void> {
    await this.inOrder((bot) => bot.tick(now));
  }

  async handleUpdate(update: Update): Promise<void> {
    await this.inOrder((bot) => bot.handle(update, Date.now()));
  }

  async setBotUsername(username: string): Promise<void> {
    this.store.setSetting("bot_username", username);
  }

  /**
   * One job at a time. Otherwise, two answers arriving together could edit the
   * group message in the wrong order and leave an old count showing.
   */
  private inOrder(job: (bot: Bot) => Promise<void>): Promise<void> {
    const { botToken, joinCode } = readSecrets(this.env);
    if (!botToken) return Promise.resolve();
    const bot = new Bot(this.store, new TelegramClient(botToken), joinCode);
    const result = this.queue.then(() => job(bot));
    this.queue = result.catch(() => undefined);
    return result;
  }
}
