/** What the bot does with each Telegram update and each cron run. */
import { CONFIRM_MS, KEEP_DAYS, MAX_MEMBERS } from "./config";
import { findOption } from "./meals";
import * as msg from "./messages";
import { dueStep, isExpired, localTime, parseVisit, visitAt, visitToOpen, type Visit } from "./schedule";
import { isValidJoinCode, safeEqual } from "./secrets";
import type { Member, Store } from "./store";
import type { CallbackQuery, Keyboard, Message, Result, Telegram, Update } from "./telegram";

const DAY_MS = 86_400_000;

export class Bot {
  constructor(
    private readonly store: Store,
    private readonly telegram: Telegram,
    private readonly joinCode: string,
  ) {}

  /** Runs on every cron trigger. */
  async tick(now: number): Promise<void> {
    const visit = this.currentVisit(now);
    await this.sendPrompts(visit, now);
    await this.syncGroup(now);
  }

  async handle(update: Update, now: number): Promise<void> {
    if (!this.store.claimUpdate(update.update_id, now)) return;
    if (update.callback_query) await this.onButton(update.callback_query, now);
    else if (update.message) await this.onMessage(update.message, now);
  }

  // Visits

  /**
   * The visit people are answering for. Exactly one is open at any time.
   * Closes it first if its time is up, so nothing depends on cron being punctual.
   */
  private currentVisit(now: number): Visit {
    const local = localTime(now);
    const open = parseVisit(this.store.openVisitId() ?? "");
    if (!open) return this.openVisit(visitAt(local), now);
    return isExpired(open, local) ? this.closeVisit(open, null, now) : open;
  }

  /** Closes a visit and returns the next one, now open for answers. */
  private closeVisit(visit: Visit, by: string | null, now: number): Visit {
    this.store.closeVisit(visit.id, now, by);
    return this.openVisit(visitToOpen(visit, localTime(now)), now);
  }

  private openVisit(visit: Visit, now: number): Visit {
    this.store.openVisit(visit.id);
    this.store.setSetting("confirm_at", null);
    this.store.prune(now - 7 * DAY_MS, localTime(now - KEEP_DAYS * DAY_MS).slice(0, 10));
    return visit;
  }

  // Private questions and reminders

  private async sendPrompts(visit: Visit, now: number): Promise<void> {
    const step = dueStep(visit, localTime(now));
    if (step === null) return;
    for (const { id, choice } of this.store.replies(visit.id)) {
      // Claimed before sending: if we crash or time out in between, a reminder
      // may be lost, but it is never sent twice.
      if (choice !== null || !this.store.claimPrompt(visit.id, id, step)) continue;
      const sent = await this.send(id, msg.promptText(visit, step), msg.answerButtons(visit));
      // "Too many requests" means it was certainly not delivered, so retry later.
      if (!sent.ok && sent.code === 429) this.store.releasePrompt(visit.id, id, step);
    }
  }

  // Messages

  private async onMessage(message: Message, now: number): Promise<void> {
    const { chat, from } = message;
    if (message.migrate_to_chat_id && chat.id === this.store.groupId) {
      this.moveGroup(message.migrate_to_chat_id);
      return this.syncGroup(now);
    }
    if (!from || from.is_bot) return;

    const [, command, botName, argument = ""] =
      /^\/(\w+)(?:@(\w+))?(?:\s+(.*))?$/s.exec(message.text ?? "") ?? [];
    const username = this.store.getSetting("bot_username");
    if (botName && username && botName.toLowerCase() !== username.toLowerCase()) return;

    const isPrivate = chat.type === "private";
    const member = this.store.member(from.id);
    if (!member) {
      if (isPrivate && command === "start") await this.join(from.id, from.first_name, argument.trim(), now);
      return;
    }
    this.updateName(member, from.first_name, now);
    await (isPrivate
      ? this.onPrivateCommand(command, member, now)
      : this.onGroupCommand(command, chat, now));
  }

  private async join(id: number, name: string, code: string, now: number): Promise<void> {
    if (!isValidJoinCode(this.joinCode) || !(await safeEqual(code, this.joinCode))) return;
    if (this.store.members().length >= MAX_MEMBERS) return;
    this.store.saveMember(id, name, now);
    const visit = this.currentVisit(now);
    // The status message below already asks, so don't repeat it on the next tick.
    const step = dueStep(visit, localTime(now));
    if (step !== null) this.store.claimPrompt(visit.id, id, step);
    await this.send(id, `👋 Welcome, ${msg.escapeHtml(name)}!\n\n${msg.HELP}`);
    await this.sendPrivateStatus(id, now);
    await this.syncGroup(now);
  }

  private async onPrivateCommand(command: string | undefined, member: Member, now: number): Promise<void> {
    switch (command) {
      case "start":
      case "status":
        await this.sendPrivateStatus(member.id, now);
        break;
      case "linkgroup":
        await this.send(member.id, "Send /linkgroup inside your group, after adding me to it.");
        break;
      case "leave":
        this.store.removeMember(member.id, this.currentVisit(now).id);
        await this.send(member.id, "You have left and won't be counted or reminded. Open the join link to come back.");
        break;
      default:
        await this.send(member.id, msg.HELP);
    }
    await this.syncGroup(now);
  }

  private async onGroupCommand(command: string | undefined, chat: Message["chat"], now: number): Promise<void> {
    if (chat.type !== "group" && chat.type !== "supergroup") return;
    if (command === "linkgroup") {
      this.store.setSetting("group_id", String(chat.id));
      await this.repostGroupStatus(now);
    } else if (command === "status") {
      if (chat.id === this.store.groupId) await this.repostGroupStatus(now);
      else await this.send(chat.id, "This group isn't linked yet. Send /linkgroup to show the live count here.");
    }
  }

  // Buttons

  private async onButton(query: CallbackQuery, now: number): Promise<void> {
    const member = this.store.member(query.from.id);
    if (!member) return;
    this.updateName(member, query.from.first_name, now);

    const action = msg.decodeAction(query.data ?? "");
    const visit = action && parseVisit(action.visitId);
    if (!action || !visit) return this.toast(query, "That button no longer works.");

    const message = query.message;
    const isPrivate = message?.chat.type === "private";
    const current = this.currentVisit(now);

    if (visit.id !== current.id) {
      await this.toast(query, "That meal is already closed. Nothing was changed.", true);
      if (message) await this.showClosed(message, visit);
      return this.syncGroup(now);
    }

    let confirming = false;
    switch (action.type) {
      case "answer": {
        const option = findOption(visit.config, action.choice);
        if (!option) return this.toast(query, "That button no longer works.");
        this.store.answer(visit.id, member.id, option.id);
        await this.toast(query, `Saved: ${option.label}`);
        break;
      }
      case "done":
        if (dueStep(visit, localTime(now)) === null) {
          return this.toast(query, "It is too early to mark this visit as done.", true);
        }
        confirming = true;
        if (!isPrivate) this.store.setSetting("confirm_at", String(now));
        await this.toast(query, "Is the cook finished? Please confirm.");
        break;
      case "confirm":
        if (!(now - action.askedAt <= CONFIRM_MS)) {
          await this.toast(query, "That took too long. Press “Cooking done” again.");
          break;
        }
        this.closeVisit(visit, member.name, now);
        await this.toast(query, "Marked as done.");
        if (message && isPrivate) await this.showClosed(message, visit);
        return this.syncGroup(now);
      case "cancel":
        if (!isPrivate) this.store.setSetting("confirm_at", null);
        await this.toast(query, "Not marked as done.");
        break;
      case "refresh":
        await this.toast(query, "Up to date.");
    }

    if (message && isPrivate) {
      const view = this.privateStatus(visit, member.id, now);
      await this.edit(message.chat.id, message.message_id, view.text,
        confirming ? msg.confirmButtons(visit, now) : view.buttons);
    }
    await this.syncGroup(now);
  }

  /** Replaces an old message with its final result and removes its buttons. */
  private async showClosed(message: Message, visit: Visit): Promise<void> {
    const row = this.store.visit(visit.id);
    const text = row?.closed_at
      ? `${msg.statusText(visit, row, this.store.replies(visit.id))}\n\nSend /status for the next meal.`
      : "This meal is closed. Send /status for the next one.";
    await this.edit(message.chat.id, message.message_id, text, []);
  }

  private toast(query: CallbackQuery, text: string, alert = false): Promise<void> {
    return this.telegram
      .call("answerCallbackQuery", { callback_query_id: query.id, text, show_alert: alert })
      .then(() => undefined);
  }

  // Private status

  private privateStatus(visit: Visit, memberId: number, now: number): { text: string; buttons: Keyboard } {
    const replies = this.store.replies(visit.id);
    const choice = replies.find((r) => r.id === memberId)?.choice ?? null;
    return {
      text: [
        msg.statusText(visit, this.store.visit(visit.id), replies),
        "",
        msg.personalLine(visit.config, choice),
        `<i>As of ${msg.timeLabel(now)}</i>`,
      ].join("\n"),
      buttons: [...msg.answerButtons(visit), ...this.doneButtonIfStarted(visit, now), ...msg.refreshButton(visit)],
    };
  }

  private async sendPrivateStatus(memberId: number, now: number): Promise<void> {
    const view = this.privateStatus(this.currentVisit(now), memberId, now);
    await this.send(memberId, view.text, view.buttons);
  }

  /** Hidden until the visit's question is due, so tomorrow can't be closed tonight. */
  private doneButtonIfStarted(visit: Visit, now: number): Keyboard {
    return dueStep(visit, localTime(now)) === null ? [] : msg.doneButton(visit);
  }

  // Group status

  /**
   * Makes the group match the database: finishes closed visits, then sends or
   * edits the live message. Safe to call any time, and cron retries failures.
   */
  private async syncGroup(now: number, canRetry = true): Promise<void> {
    const visit = this.currentVisit(now);
    const messages = this.store.statusMessages();

    for (const old of messages.filter((m) => m.visit_id !== visit.id)) {
      const closed = parseVisit(old.visit_id);
      const result = closed && await this.edit(old.chat_id, old.message_id,
        msg.statusText(closed, this.store.visit(closed.id), this.store.replies(closed.id)), []);
      if (!result || result.ok || !isTemporary(result)) this.store.forgetStatusMessage(old.visit_id);
    }

    const chatId = this.store.groupId;
    if (chatId === null) return;
    const text = msg.statusText(visit, this.store.visit(visit.id), this.store.replies(visit.id));
    const buttons = this.groupButtons(visit, now);
    const rendered = JSON.stringify([text, buttons]);

    const live = messages.find((m) => m.visit_id === visit.id);
    if (live?.rendered === rendered) return;
    if (live) {
      const edited = await this.edit(live.chat_id, live.message_id, text, buttons);
      if (edited.ok) return this.store.saveStatusMessage({ ...live, rendered });
      if (isTemporary(edited)) return;
      // Someone deleted the message, or it can't be edited: send a new one.
      this.store.forgetStatusMessage(visit.id);
    }

    const sent = await this.send(chatId, text, buttons, true);
    if (sent.ok) {
      this.store.saveStatusMessage({
        visit_id: visit.id, chat_id: chatId, message_id: sent.result.message_id, rendered });
    } else if (sent.migrateTo && canRetry) {
      this.moveGroup(sent.migrateTo);
      await this.syncGroup(now, false);
    }
  }

  private groupButtons(visit: Visit, now: number): Keyboard {
    const askedAt = Number(this.store.getSetting("confirm_at") ?? NaN);
    if (now - askedAt <= CONFIRM_MS) return msg.confirmButtons(visit, askedAt);
    return [...msg.answerButtons(visit), ...this.doneButtonIfStarted(visit, now)];
  }

  /** Moves the live message to the bottom of the chat, keeping just one. */
  private async repostGroupStatus(now: number): Promise<void> {
    const visit = this.currentVisit(now);
    const find = () => this.store.statusMessages().find((m) => m.visit_id === visit.id);
    const old = find();
    this.store.forgetStatusMessage(visit.id);
    await this.syncGroup(now);
    if (!old) return;
    if (find()) await this.telegram.call("deleteMessage", { chat_id: old.chat_id, message_id: old.message_id });
    else this.store.saveStatusMessage(old);
  }

  /** Telegram gives a group a new id when it becomes a supergroup. */
  private moveGroup(newId: number): void {
    this.store.setSetting("group_id", String(newId));
    for (const m of this.store.statusMessages()) this.store.forgetStatusMessage(m.visit_id);
  }

  // Helpers

  private updateName(member: Member, name: string, now: number): void {
    if (member.name !== name) this.store.saveMember(member.id, name, now);
  }

  private send(chatId: number, text: string, buttons: Keyboard = [], silent = false): Promise<Result<Message>> {
    return this.telegram.call<Message>("sendMessage", {
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      disable_notification: silent,
      ...(buttons.length > 0 && { reply_markup: { inline_keyboard: buttons } }),
    });
  }

  private async edit(chatId: number, messageId: number, text: string, buttons: Keyboard): Promise<Result> {
    const result = await this.telegram.call("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: buttons },
    });
    // Telegram reports an edit that changes nothing as an error. For us it is success.
    return !result.ok && result.description.includes("message is not modified")
      ? { ok: true, result: null }
      : result;
  }
}

/** Worth trying again later, unlike "message not found". */
function isTemporary(result: Extract<Result, { ok: false }>): boolean {
  return result.code === null || result.code === 429 || result.code >= 500;
}
