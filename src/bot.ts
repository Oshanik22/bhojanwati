/** What the bot does with each Telegram update and each cron run. */
import { CONFIRM_MS, EATEN_OPEN_HOURS, KEEP_DAYS, MAX_GUESTS, MAX_MEMBERS, type Meal } from "./config";
import { findOption, plates } from "./meals";
import * as msg from "./messages";
import { canBeDone, dueStep, eatenStep, isExpired, localTime, parseVisit, visitAt, visitToOpen, type Visit } from "./schedule";
import { isValidJoinCode, safeEqual } from "./secrets";
import type { Member, Store } from "./store";
import type { CallbackQuery, Keyboard, Message, Result, Telegram, Update } from "./telegram";

const DAY_MS = 86_400_000;

/** A cooked meal that people are now eating. */
interface Serving {
  visit: Visit;
  meal: Meal;
  /** 0 when the question is due, 1 when the reminder is. */
  step: 0 | 1;
}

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
    await this.askWhoHasEaten(now);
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
    this.store.setSummary(visit.id, this.statusText(visit));
    if (!this.isNoCook(visit)) this.saveEaters(visit);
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
    if (step === null || this.isNoCook(visit)) return;
    const silent = visit.config.prompts[step]?.silent;
    for (const { id, choice, away } of this.store.replies(visit.id)) {
      // Claimed before sending: if we crash or time out in between, a reminder
      // may be lost, but it is never sent twice.
      if (away || choice !== null || !this.store.claimPrompt(visit.id, id, step)) continue;
      const sent = await this.send(id, msg.promptText(visit, step), msg.answerButtons(visit), silent);
      // "Too many requests" means it was certainly not delivered, so retry later.
      if (!sent.ok && sent.code === 429) this.store.releasePrompt(visit.id, id, step);
    }
  }

  // Who has eaten

  /** Fixes the list when cooking ends, so going away later doesn't change it. */
  private saveEaters(visit: Visit): void {
    for (const reply of this.store.replies(visit.id)) {
      for (const meal of visit.config.meals) {
        if (plates(visit.config, reply, meal) > 0) this.store.addEater(visit.id, meal, reply, reply.guests);
      }
    }
  }

  private servings(now: number): Serving[] {
    return this.store.visitsClosedSince(now - EATEN_OPEN_HOURS * 3_600_000).flatMap((row) => {
      const visit = parseVisit(row.id);
      if (!visit || row.closed_at === null) return [];
      const closedAt = row.closed_at;
      return visit.config.meals.flatMap((meal) => {
        const step = eatenStep(visit, meal, closedAt, now);
        return step === null || this.store.eaters(visit.id, meal).length === 0 ? [] : [{ visit, meal, step }];
      });
    });
  }

  private async askWhoHasEaten(now: number): Promise<void> {
    for (const { visit, meal, step } of this.servings(now)) {
      for (const id of this.store.eatersToAsk(visit.id, meal)) {
        // Claimed first, for the same reason as in sendPrompts.
        if (!this.store.claimEatenAsk(visit.id, meal, id, step)) continue;
        const sent = await this.send(id, msg.eatenPrompt(meal, step), msg.eatenButtons(visit, meal));
        if (!sent.ok && sent.code === 429) this.store.releaseEatenAsk(visit.id, meal, id, step);
      }
    }
  }

  private async onEatenButton(
    query: CallbackQuery, member: Member, visit: Visit,
    action: Extract<msg.Action, { type: "eaten" }>, now: number,
  ): Promise<void> {
    const { meal, state } = action;
    const message = query.message?.chat.type === "private" ? query.message : undefined;
    if (!this.servings(now).some((s) => s.visit.id === visit.id && s.meal === meal)) {
      await this.toast(query, `It is too late to change this ${meal}. Nothing was changed.`, true);
      if (message) await this.edit(message.chat.id, message.message_id, this.eatenText(visit, meal), []);
      return;
    }
    const isListed = this.store.eaters(visit.id, meal).some((e) => e.member_id === member.id);
    if (!isListed) {
      if (state !== "eaten") {
        return this.toast(query, `You weren't counted for this ${meal}. Tap Eaten if you had some.`, true);
      }
      this.store.addEater(visit.id, meal, member, 0);
    }
    this.store.setEaten(visit.id, meal, member.id, state);
    const label = msg.EATEN_LABELS[state ?? "not"];
    await this.toast(query, `Saved: ${label}`);
    if (message) {
      await this.edit(message.chat.id, message.message_id,
        `${this.eatenText(visit, meal)}\n\nYour answer: <b>${label}</b>`, msg.eatenButtons(visit, meal));
    }
    await this.syncGroup(now);
  }

  private eatenText(visit: Visit, meal: Meal): string {
    return msg.eatenText(visit, meal, this.store.eaters(visit.id, meal));
  }

  /** One silent message per meal in the group, edited as people eat. */
  private async syncEaten(now: number): Promise<void> {
    const servings = this.servings(now);
    for (const old of this.store.eatenMessages()) {
      if (servings.some((s) => s.visit.id === old.visit_id && s.meal === old.meal)) continue;
      const visit = parseVisit(old.visit_id);
      const result = visit && await this.edit(old.chat_id, old.message_id, this.eatenText(visit, old.meal), []);
      if (!result || result.ok || !isTemporary(result)) this.store.forgetEatenMessage(old.visit_id, old.meal);
    }

    const chatId = this.store.groupId;
    if (chatId === null) return;
    for (const { visit, meal } of servings) {
      const rendered = this.eatenText(visit, meal);
      const buttons = msg.eatenButtons(visit, meal);
      const live = this.store.eatenMessages().find((m) => m.visit_id === visit.id && m.meal === meal);
      if (live?.rendered === rendered) continue;
      if (live) {
        const edited = await this.edit(live.chat_id, live.message_id, rendered, buttons);
        if (edited.ok) this.store.saveEatenMessage({ ...live, rendered });
        if (edited.ok || isTemporary(edited)) continue;
      }
      const sent = await this.send(chatId, rendered, buttons, true);
      if (sent.ok) {
        this.store.saveEatenMessage({
          visit_id: visit.id, meal, chat_id: chatId, message_id: sent.result.message_id, rendered });
      }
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
    this.skipDuePrompt(id, now);
    await this.send(id, `👋 Welcome, ${msg.escapeHtml(name)}!\n\n${msg.HELP}`);
    await this.sendPrivateStatus(id, now);
    await this.syncGroup(now);
  }

  /** For when we are about to show the answer buttons anyway. */
  private skipDuePrompt(memberId: number, now: number): void {
    const visit = this.currentVisit(now);
    const step = dueStep(visit, localTime(now));
    if (step !== null) this.store.claimPrompt(visit.id, memberId, step);
  }

  private async setAway(member: Member, away: boolean, now: number): Promise<void> {
    const visit = this.currentVisit(now);
    const changed = this.store.replies(visit.id).find((r) => r.id === member.id)?.away !== away;
    this.store.setAway(member.id, away);
    if (away) {
      this.store.clearAnswer(visit.id, member.id);
      await this.send(member.id, "🧳 You are away. You count as not eating, and I won't ask, until you send /back.");
    } else {
      this.skipDuePrompt(member.id, now);
      await this.sendPrivateStatus(member.id, now);
    }
    await this.syncGroup(now);
    if (changed) await this.announce(visit, `${msg.escapeHtml(member.name)} is ${away ? "away" : "back"}.`);
  }

  private async onPrivateCommand(command: string | undefined, member: Member, now: number): Promise<void> {
    switch (command) {
      case "start":
      case "status":
        await this.sendPrivateStatus(member.id, now);
        break;
      case "away":
      case "back":
        return this.setAway(member, command === "away", now);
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
    if (action.type === "eaten") return this.onEatenButton(query, member, visit, action, now);

    if (visit.id !== current.id) {
      await this.toast(query, "That meal is already closed. Nothing was changed.", true);
      if (message) await this.showClosed(message, visit);
      return this.syncGroup(now);
    }

    const noCook = this.isNoCook(visit);
    if (noCook && action.type !== "noCook" && action.type !== "refresh") {
      await this.toast(query, "The cook isn't coming for this meal. Nothing was changed.", true);
      if (message && isPrivate) await this.showPrivateStatus(message, visit, member.id, now);
      return;
    }

    const name = msg.escapeHtml(member.name);
    const mine = this.store.replies(visit.id).find((r) => r.id === member.id)!;
    /** Tells the group about a change, after the live message is updated. */
    let news: string | null = null;
    let confirming = false;
    switch (action.type) {
      case "answer": {
        const option = findOption(visit.config, action.choice);
        if (!option) return this.toast(query, "That button no longer works.");
        const before = findOption(visit.config, mine.choice);
        // Guests eat what their host eats, so they go if the host isn't eating.
        this.store.answer(visit.id, member.id, option.id, option.meals.length > 0 ? mine.guests : 0);
        this.store.setAway(member.id, false);
        if (mine.away) news = `${name} is back: ${option.label}.`;
        else if (before && before !== option) news = `${name} changed from ${before.label} to ${option.label}.`;
        await this.toast(query, `Saved: ${option.label}`);
        break;
      }
      case "guest": {
        const option = findOption(visit.config, mine.choice);
        if (!option || option.meals.length === 0) {
          return this.toast(query, "Guests eat what you eat, so first choose a meal for yourself.", true);
        }
        const guests = Math.min(MAX_GUESTS, Math.max(0, mine.guests + action.change));
        if (guests !== mine.guests) {
          this.store.answer(visit.id, member.id, option.id, guests);
          news = guests === 0 ? `${name} has no guests now.` : `${name} has ${guests} guest${guests === 1 ? "" : "s"}.`;
        }
        await this.toast(query, `Your guests: ${guests}`);
        break;
      }
      case "noCook":
        if (noCook !== action.on) {
          this.store.setNoCook(visit.id, action.on ? member.name : null);
          this.store.setSetting("confirm_at", null);
          news = action.on ? `${name} says the cook isn't coming.` : `${name} says the cook is coming after all.`;
        }
        await this.toast(query, action.on ? "Marked as no cook." : "The cook is coming.");
        break;
      case "done":
        if (!canBeDone(visit, localTime(now))) {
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

    if (message && isPrivate) await this.showPrivateStatus(message, visit, member.id, now, confirming);
    await this.syncGroup(now);
    if (news) await this.announce(visit, news);
  }

  private async showPrivateStatus(
    message: Message, visit: Visit, memberId: number, now: number, confirming = false,
  ): Promise<void> {
    const view = this.privateStatus(visit, memberId, now);
    await this.edit(message.chat.id, message.message_id, view.text,
      confirming ? msg.confirmButtons(visit, now) : view.buttons);
  }

  /** A normal group message, because edits to the live one don't notify anybody. */
  private async announce(visit: Visit, news: string): Promise<void> {
    const chatId = this.store.groupId;
    if (chatId === null) return;
    const totals = this.isNoCook(visit) ? "" : `\n${msg.totalsLine(visit, this.store.replies(visit.id))}`;
    await this.send(chatId, `🔔 <b>${msg.visitTitle(visit)}</b>\n${news}${totals}`);
  }

  /** Replaces an old message with its final result and removes its buttons. */
  private async showClosed(message: Message, visit: Visit): Promise<void> {
    const row = this.store.visit(visit.id);
    const text = row?.summary
      ? `${row.summary}\n\nSend /status for the next meal.`
      : "This meal is closed. Send /status for the next one.";
    await this.edit(message.chat.id, message.message_id, text, []);
  }

  private toast(query: CallbackQuery, text: string, alert = false): Promise<void> {
    return this.telegram
      .call("answerCallbackQuery", { callback_query_id: query.id, text, show_alert: alert })
      .then(() => undefined);
  }

  // Private status

  private statusText(visit: Visit): string {
    return msg.statusText(visit, this.store.visit(visit.id), this.store.replies(visit.id));
  }

  private isNoCook(visit: Visit): boolean {
    return Boolean(this.store.visit(visit.id)?.no_cook_by);
  }

  private privateStatus(visit: Visit, memberId: number, now: number): { text: string; buttons: Keyboard } {
    const mine = this.store.replies(visit.id).find((r) => r.id === memberId);
    const personal = msg.personalLine(visit.config, mine?.choice ?? null, mine?.away ?? false);
    return {
      text: [
        this.statusText(visit),
        "",
        ...this.servings(now).flatMap((s) => [this.eatenText(s.visit, s.meal), ""]),
        ...(this.isNoCook(visit) ? [] : [personal]),
        `<i>As of ${msg.timeLabel(now)}</i>`,
      ].join("\n"),
      buttons: [...this.visitButtons(visit, now), ...msg.refreshButton(visit)],
    };
  }

  private async sendPrivateStatus(memberId: number, now: number): Promise<void> {
    const view = this.privateStatus(this.currentVisit(now), memberId, now);
    await this.send(memberId, view.text, view.buttons);
  }

  private visitButtons(visit: Visit, now: number): Keyboard {
    if (this.isNoCook(visit)) return [[msg.noCookButton(visit, false)]];
    const noCook = msg.noCookButton(visit, true);
    return [
      ...msg.answerButtons(visit),
      ...msg.guestButtons(visit),
      canBeDone(visit, localTime(now)) ? [msg.doneButton(visit), noCook] : [noCook],
    ];
  }

  // Group status

  private async syncGroup(now: number): Promise<void> {
    await this.syncEaten(now);
    await this.syncStatus(now);
  }

  /**
   * Makes the group match the database: finishes closed visits, then sends or
   * edits the live message. Safe to call any time, and cron retries failures.
   */
  private async syncStatus(now: number, canRetry = true): Promise<void> {
    const visit = this.currentVisit(now);
    const messages = this.store.statusMessages();

    for (const old of messages.filter((m) => m.visit_id !== visit.id)) {
      const closed = parseVisit(old.visit_id);
      const result = closed && await this.edit(old.chat_id, old.message_id,
        this.store.visit(closed.id)?.summary ?? this.statusText(closed), []);
      if (!result || result.ok || !isTemporary(result)) this.store.forgetStatusMessage(old.visit_id);
    }

    const chatId = this.store.groupId;
    if (chatId === null) return;
    const text = this.statusText(visit);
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
      await this.syncStatus(now, false);
    }
  }

  private groupButtons(visit: Visit, now: number): Keyboard {
    const askedAt = Number(this.store.getSetting("confirm_at") ?? NaN);
    if (now - askedAt <= CONFIRM_MS) return msg.confirmButtons(visit, askedAt);
    return this.visitButtons(visit, now);
  }

  /** Moves the live messages to the bottom of the chat, keeping one of each. */
  private async repostGroupStatus(now: number): Promise<void> {
    const visit = this.currentVisit(now);
    const find = () => this.store.statusMessages().find((m) => m.visit_id === visit.id);
    const old = find();
    this.store.forgetStatusMessage(visit.id);
    const eaten = this.store.eatenMessages();
    for (const m of eaten) this.store.forgetEatenMessage(m.visit_id, m.meal);
    await this.syncGroup(now);
    for (const m of eaten) {
      const isResent = this.store.eatenMessages().some((n) => n.visit_id === m.visit_id && n.meal === m.meal);
      if (isResent) await this.telegram.call("deleteMessage", { chat_id: m.chat_id, message_id: m.message_id });
      else this.store.saveEatenMessage(m);
    }
    if (!old) return;
    if (find()) await this.telegram.call("deleteMessage", { chat_id: old.chat_id, message_id: old.message_id });
    else this.store.saveStatusMessage(old);
  }

  /** Telegram gives a group a new id when it becomes a supergroup. */
  private moveGroup(newId: number): void {
    this.store.setSetting("group_id", String(newId));
    for (const m of this.store.statusMessages()) this.store.forgetStatusMessage(m.visit_id);
    for (const m of this.store.eatenMessages()) this.store.forgetEatenMessage(m.visit_id, m.meal);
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
