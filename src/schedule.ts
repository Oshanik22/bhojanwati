/**
 * Pure schedule logic: no Telegram, no storage, no clock.
 *
 * Local times are "YYYY-MM-DDTHH:MM" strings, which sort in time order, so
 * comparing two moments is plain string comparison.
 */
import { EATEN_ASK, EATEN_REMIND_MINUTES, TIME_ZONE, VISITS, type Meal, type VisitConfig } from "./config";

export interface Visit {
  /** "2026-01-31-1". Ids sort in the order the visits happen. */
  id: string;
  date: string;
  config: VisitConfig;
}

const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function localTime(ms: number): string {
  const p = Object.fromEntries(clock.formatToParts(ms).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

function makeVisit(date: string, config: VisitConfig): Visit {
  return { id: `${date}-${config.slot}`, date, config };
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Returns null for anything that is not a real visit id. */
export function parseVisit(id: string): Visit | null {
  const match = /^(\d{4}-\d{2}-\d{2})-(\w+)$/.exec(id);
  const config = VISITS.find((v) => v.slot === match?.[2]);
  return match?.[1] && config ? makeVisit(match[1], config) : null;
}

export function visitAfter(visit: Visit): Visit {
  const next = VISITS[VISITS.indexOf(visit.config) + 1];
  return next ? makeVisit(visit.date, next) : makeVisit(addDays(visit.date, 1), VISITS[0]!);
}

/** The first visit that has not reached its closing time. */
export function visitAt(now: string): Visit {
  const date = now.slice(0, 10);
  const config = VISITS.find((v) => now < `${date}T${v.close}`);
  return config ? makeVisit(date, config) : makeVisit(addDays(date, 1), VISITS[0]!);
}

export function isExpired(visit: Visit, now: string): boolean {
  return now >= `${visit.date}T${visit.config.close}`;
}

/** The visit to open once `closed` is over, skipping any missed in an outage. */
export function visitToOpen(closed: Visit, now: string): Visit {
  const next = visitAfter(closed);
  const current = visitAt(now);
  return next.id > current.id ? next : current;
}

/**
 * The latest message that is due: 0 is the question, 1 and up are reminders,
 * null means it is too early for any. Only the latest counts, so a late cron
 * run sends one message and not a backlog.
 */
export function dueStep(visit: Visit, now: string): number | null {
  const step = visit.config.prompts.findLastIndex(
    (p) => now >= `${p.dayBefore ? addDays(visit.date, -1) : visit.date}T${p.time}`);
  return step < 0 ? null : step;
}

/**
 * Which "Have you eaten?" message is due: 0 is the question, 1 is the only
 * reminder, null means it is too early for either.
 */
export function eatenStep(visit: Visit, meal: Meal, closedAt: number, now: number): 0 | 1 | null {
  const ask = EATEN_ASK[meal];
  const start = "at" in ask
    ? `${visit.date}T${ask.at}`
    : localTime(closedAt + ask.minutesAfterCooking * 60_000);
  if (localTime(now - EATEN_REMIND_MINUTES * 60_000) >= start) return 1;
  return localTime(now) >= start ? 0 : null;
}

export function canBeDone(visit: Visit, now: string): boolean {
  return now >= `${visit.date}T${visit.config.doneFrom}`;
}
