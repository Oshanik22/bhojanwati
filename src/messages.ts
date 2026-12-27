/** Turns meal data into Telegram text and buttons. */
import type { VisitConfig } from "./config";
import { findOption, tally, type Reply } from "./meals";
import { localTime, type Visit } from "./schedule";
import type { VisitRow } from "./store";
import type { Keyboard } from "./telegram";

/** Button data. Each button names its visit, so it can never act on another one. */
export type Action =
  | { type: "answer"; visitId: string; choice: string }
  | { type: "done"; visitId: string }
  | { type: "confirm"; visitId: string; askedAt: number }
  | { type: "cancel"; visitId: string }
  | { type: "refresh"; visitId: string };

const CODES = { answer: "a", done: "d", confirm: "y", cancel: "n", refresh: "r" } as const;

export function encodeAction(action: Action): string {
  const extra =
    action.type === "answer" ? `:${action.choice}`
    : action.type === "confirm" ? `:${action.askedAt}`
    : "";
  return `${CODES[action.type]}:${action.visitId}${extra}`;
}

export function decodeAction(data: string): Action | null {
  const [code, visitId, extra] = data.split(":");
  if (!visitId) return null;
  switch (code) {
    case CODES.answer: return extra ? { type: "answer", visitId, choice: extra } : null;
    case CODES.done: return { type: "done", visitId };
    case CODES.confirm: return { type: "confirm", visitId, askedAt: Number(extra) };
    case CODES.cancel: return { type: "cancel", visitId };
    case CODES.refresh: return { type: "refresh", visitId };
    default: return null;
  }
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const capitalise = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** "Sat 31 Jan" */
function dayLabel(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const part = (options: Intl.DateTimeFormatOptions) =>
    d.toLocaleDateString("en-US", { timeZone: "UTC", ...options });
  return `${part({ weekday: "short" })} ${d.getUTCDate()} ${part({ month: "short" })}`;
}

/** "9:05 AM" */
export function timeLabel(ms: number): string {
  const [hour, minute] = localTime(ms).slice(11).split(":");
  return `${Number(hour) % 12 || 12}:${minute} ${Number(hour) < 12 ? "AM" : "PM"}`;
}

export function visitTitle(visit: Visit): string {
  return `${visit.config.name}, ${dayLabel(visit.date)}`;
}

/** Tells apart two people with the same first name: "Asha", "Asha (2)". */
function uniqueNames(replies: readonly Reply[]): Reply[] {
  const seen = new Map<string, number>();
  return replies.map((r) => {
    const n = (seen.get(r.name) ?? 0) + 1;
    seen.set(r.name, n);
    return n === 1 ? r : { ...r, name: `${r.name} (${n})` };
  });
}

export function statusText(visit: Visit, row: VisitRow | undefined, replies: readonly Reply[]): string {
  const { totals, groups, noReply } = tally(visit.config, uniqueNames(replies));
  const list = (names: string[]) => names.map(escapeHtml).join(", ");
  const lines = [
    `🍽 <b>${visitTitle(visit)}</b>`,
    "",
    ...totals.map((t) => `<b>${capitalise(t.meal)}: ${t.count}</b>`),
    "",
    ...groups
      .filter((g) => g.names.length > 0)
      .map((g) => `${g.option.icon} ${g.option.label}: ${list(g.names)}`),
  ];
  if (noReply.length > 0) lines.push(`❔ No reply (counted as eating): ${list(noReply)}`);
  if (row?.closed_at) {
    const time = timeLabel(row.closed_at);
    lines.push("", row.closed_by
      ? `👩‍🍳 Cooking done. Marked by ${escapeHtml(row.closed_by)} at ${time}.`
      : `🔒 Closed automatically at ${time}.`);
  }
  return lines.join("\n");
}

export function promptText(visit: Visit, step: number): string {
  return step === 0
    ? `🍽 <b>${visitTitle(visit)}</b>\nAre you eating?`
    : `⏰ <b>Reminder: ${visitTitle(visit)}</b>\nAre you eating? No reply counts as eating.`;
}

export function personalLine(config: VisitConfig, choice: string | null): string {
  const option = findOption(config, choice);
  return option
    ? `Your answer: <b>${option.label}</b>. You can change it until cooking is done.`
    : "You haven't answered yet.";
}

export function answerButtons(visit: Visit): Keyboard {
  const buttons = visit.config.options.map((o) => ({
    text: `${o.icon} ${o.label}`,
    callback_data: encodeAction({ type: "answer", visitId: visit.id, choice: o.id }),
  }));
  const rows: Keyboard = [];
  for (let i = 0; i < buttons.length; i += 2) rows.push(buttons.slice(i, i + 2));
  return rows;
}

export function doneButton(visit: Visit): Keyboard {
  return [[{ text: "👩‍🍳 Cooking done", callback_data: encodeAction({ type: "done", visitId: visit.id }) }]];
}

export function refreshButton(visit: Visit): Keyboard {
  return [[{ text: "🔄 Refresh", callback_data: encodeAction({ type: "refresh", visitId: visit.id }) }]];
}

export function confirmButtons(visit: Visit, askedAt: number): Keyboard {
  return [
    [{ text: `Yes, ${visit.config.name.toLowerCase()} is done`,
       callback_data: encodeAction({ type: "confirm", visitId: visit.id, askedAt }) }],
    [{ text: "No, go back", callback_data: encodeAction({ type: "cancel", visitId: visit.id }) }],
  ];
}

export const HELP = [
  "<b>Bhojanwati</b> asks who is eating, so the cook knows how much to make.",
  "",
  "• I ask before each visit and remind you if you forget.",
  "• Tap a button to answer. Tap another one to change it.",
  "• If you don't reply, you are counted as eating.",
  "• /status shows the count, and lets you answer early.",
  "• After the cook finishes, anyone can press “Cooking done”.",
  "",
  "In your group, send /linkgroup to show the live count there.",
  "To stop using the bot, send /leave here.",
].join("\n");
