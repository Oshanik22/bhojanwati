/** All reads and writes to the Durable Object's SQLite database. */
import type { Meal } from "./config";
import type { Reply } from "./meals";

export interface Member {
  id: number;
  name: string;
}

export interface VisitRow {
  id: string;
  closed_at: number | null;
  /** First name of whoever pressed "Cooking done", or null if it timed out. */
  closed_by: string | null;
  /** First name of whoever said the cook isn't coming. */
  no_cook_by: string | null;
  /** The final status text, kept so later changes to members can't alter it. */
  summary: string | null;
}

export interface StatusMessage {
  visit_id: string;
  chat_id: number;
  message_id: number;
  /** What the message last showed, so unchanged messages are not edited. */
  rendered: string;
}

export type EatenState = "eaten" | "skipping";

/** Someone who was counted for a meal, and whether they have eaten it. */
export interface Eater {
  member_id: number;
  name: string;
  guests: number;
  /** Null means not yet. */
  state: EatenState | null;
}

export interface EatenMessage {
  visit_id: string;
  meal: Meal;
  chat_id: number;
  message_id: number;
  rendered: string;
}

type Setting = "group_id" | "bot_username" | "confirm_at";

export class Store {
  constructor(private readonly sql: SqlStorage) {
    sql.exec(`
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS members (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, joined_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS visits (
        id TEXT PRIMARY KEY, closed_at INTEGER, closed_by TEXT);
      CREATE TABLE IF NOT EXISTS answers (
        visit_id TEXT, member_id INTEGER, choice TEXT NOT NULL,
        PRIMARY KEY (visit_id, member_id));
      CREATE TABLE IF NOT EXISTS prompts (
        visit_id TEXT, member_id INTEGER, step INTEGER,
        PRIMARY KEY (visit_id, member_id, step));
      CREATE TABLE IF NOT EXISTS status_messages (
        visit_id TEXT PRIMARY KEY, chat_id INTEGER NOT NULL,
        message_id INTEGER NOT NULL, rendered TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS eaters (
        visit_id TEXT, meal TEXT, member_id INTEGER, name TEXT NOT NULL,
        guests INTEGER NOT NULL, state TEXT, asked INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (visit_id, meal, member_id));
      CREATE TABLE IF NOT EXISTS eaten_messages (
        visit_id TEXT, meal TEXT, chat_id INTEGER NOT NULL,
        message_id INTEGER NOT NULL, rendered TEXT NOT NULL,
        PRIMARY KEY (visit_id, meal));
      CREATE TABLE IF NOT EXISTS updates (id INTEGER PRIMARY KEY, seen_at INTEGER NOT NULL);
    `);
    this.addColumn("members", "away", "INTEGER NOT NULL DEFAULT 0");
    this.addColumn("answers", "guests", "INTEGER NOT NULL DEFAULT 0");
    this.addColumn("visits", "no_cook_by", "TEXT");
    this.addColumn("visits", "summary", "TEXT");
  }

  /** Upgrades a database created by an earlier version. */
  private addColumn(table: string, column: string, type: string): void {
    const columns = this.rows<{ name: string }>(`PRAGMA table_info(${table})`);
    if (!columns.some((c) => c.name === column)) {
      this.sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
  }

  private rows<T>(query: string, ...args: SqlStorageValue[]): T[] {
    return this.sql.exec(query, ...args).toArray() as T[];
  }

  // Settings

  getSetting(key: Setting): string | null {
    return this.rows<{ value: string }>("SELECT value FROM settings WHERE key = ?", key)[0]?.value ?? null;
  }

  setSetting(key: Setting, value: string | null): void {
    if (value === null) this.sql.exec("DELETE FROM settings WHERE key = ?", key);
    else this.sql.exec("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)", key, value);
  }

  get groupId(): number | null {
    const value = this.getSetting("group_id");
    return value === null ? null : Number(value);
  }

  // Members

  members(): Member[] {
    return this.rows("SELECT id, name FROM members ORDER BY joined_at, id");
  }

  member(id: number): Member | undefined {
    return this.members().find((m) => m.id === id);
  }

  saveMember(id: number, name: string, now: number): void {
    this.sql.exec(
      `INSERT INTO members (id, name, joined_at) VALUES (?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name`,
      id, name, now,
    );
  }

  removeMember(id: number, openVisitId: string): void {
    this.sql.exec("DELETE FROM members WHERE id = ?", id);
    this.clearAnswer(openVisitId, id);
    this.sql.exec("DELETE FROM eaters WHERE member_id = ? AND state IS NULL", id);
  }

  setAway(id: number, away: boolean): void {
    this.sql.exec("UPDATE members SET away = ? WHERE id = ?", away ? 1 : 0, id);
  }

  // Visits and answers

  openVisitId(): string | null {
    return this.rows<{ id: string }>(
      "SELECT id FROM visits WHERE closed_at IS NULL ORDER BY id DESC LIMIT 1")[0]?.id ?? null;
  }

  visit(id: string): VisitRow | undefined {
    return this.rows<VisitRow>("SELECT * FROM visits WHERE id = ?", id)[0];
  }

  openVisit(id: string): void {
    this.sql.exec("INSERT OR IGNORE INTO visits (id) VALUES (?)", id);
  }

  closeVisit(id: string, at: number, by: string | null): void {
    this.sql.exec("UPDATE visits SET closed_at = ?, closed_by = ? WHERE id = ?", at, by, id);
  }

  setSummary(id: string, text: string): void {
    this.sql.exec("UPDATE visits SET summary = ? WHERE id = ?", text, id);
  }

  setNoCook(id: string, by: string | null): void {
    this.sql.exec("UPDATE visits SET no_cook_by = ? WHERE id = ?", by, id);
  }

  answer(visitId: string, memberId: number, choice: string, guests: number): void {
    this.sql.exec(
      "INSERT OR REPLACE INTO answers (visit_id, member_id, choice, guests) VALUES (?, ?, ?, ?)",
      visitId, memberId, choice, guests);
  }

  clearAnswer(visitId: string, memberId: number): void {
    this.sql.exec("DELETE FROM answers WHERE visit_id = ? AND member_id = ?", visitId, memberId);
  }

  replies(visitId: string): (Reply & Member)[] {
    return this.rows<Omit<Reply, "away"> & Member & { away: number }>(
      `SELECT m.id, m.name, m.away, a.choice, COALESCE(a.guests, 0) AS guests FROM members m
       LEFT JOIN answers a ON a.member_id = m.id AND a.visit_id = ?
       ORDER BY m.joined_at, m.id`,
      visitId).map((r) => ({ ...r, away: r.away === 1 }));
  }

  // Questions and reminders

  /** Records that a message is about to be sent. False if it already was. */
  claimPrompt(visitId: string, memberId: number, step: number): boolean {
    return this.sql.exec(
      "INSERT OR IGNORE INTO prompts (visit_id, member_id, step) VALUES (?, ?, ?)",
      visitId, memberId, step).rowsWritten > 0;
  }

  releasePrompt(visitId: string, memberId: number, step: number): void {
    this.sql.exec(
      "DELETE FROM prompts WHERE visit_id = ? AND member_id = ? AND step = ?",
      visitId, memberId, step);
  }

  // Who has eaten

  visitsClosedSince(since: number): VisitRow[] {
    return this.rows("SELECT * FROM visits WHERE closed_at > ? ORDER BY id", since);
  }

  /** Keeps an existing answer if the person is already listed. */
  addEater(visitId: string, meal: Meal, member: Member, guests: number): void {
    this.sql.exec(
      "INSERT OR IGNORE INTO eaters (visit_id, meal, member_id, name, guests) VALUES (?, ?, ?, ?, ?)",
      visitId, meal, member.id, member.name, guests);
  }

  eaters(visitId: string, meal: Meal): Eater[] {
    return this.rows(
      "SELECT member_id, name, guests, state FROM eaters WHERE visit_id = ? AND meal = ? ORDER BY rowid",
      visitId, meal);
  }

  setEaten(visitId: string, meal: Meal, memberId: number, state: EatenState | null): void {
    this.sql.exec(
      "UPDATE eaters SET state = ? WHERE visit_id = ? AND meal = ? AND member_id = ?",
      state, visitId, meal, memberId);
  }

  /** Members to ask who haven't said they ate, and aren't away. */
  eatersToAsk(visitId: string, meal: Meal): number[] {
    return this.rows<{ id: number }>(
      `SELECT m.id FROM eaters e JOIN members m ON m.id = e.member_id
       WHERE e.visit_id = ? AND e.meal = ? AND e.state IS NULL AND m.away = 0 ORDER BY e.rowid`,
      visitId, meal).map((r) => r.id);
  }

  /** Records that message `step` is about to be sent. False if it already was. */
  claimEatenAsk(visitId: string, meal: Meal, memberId: number, step: number): boolean {
    return this.sql.exec(
      "UPDATE eaters SET asked = ? WHERE visit_id = ? AND meal = ? AND member_id = ? AND asked < ?",
      step + 1, visitId, meal, memberId, step + 1).rowsWritten > 0;
  }

  releaseEatenAsk(visitId: string, meal: Meal, memberId: number, step: number): void {
    this.sql.exec(
      "UPDATE eaters SET asked = ? WHERE visit_id = ? AND meal = ? AND member_id = ?",
      step, visitId, meal, memberId);
  }

  eatenMessages(): EatenMessage[] {
    return this.rows("SELECT * FROM eaten_messages ORDER BY visit_id, meal");
  }

  saveEatenMessage(m: EatenMessage): void {
    this.sql.exec(
      `INSERT OR REPLACE INTO eaten_messages (visit_id, meal, chat_id, message_id, rendered)
       VALUES (?, ?, ?, ?, ?)`,
      m.visit_id, m.meal, m.chat_id, m.message_id, m.rendered);
  }

  forgetEatenMessage(visitId: string, meal: Meal): void {
    this.sql.exec("DELETE FROM eaten_messages WHERE visit_id = ? AND meal = ?", visitId, meal);
  }

  // Group status messages

  /** Oldest first. Holds the open visit, plus any final edit still to be made. */
  statusMessages(): StatusMessage[] {
    return this.rows("SELECT * FROM status_messages ORDER BY visit_id");
  }

  saveStatusMessage(m: StatusMessage): void {
    this.sql.exec(
      `INSERT OR REPLACE INTO status_messages (visit_id, chat_id, message_id, rendered)
       VALUES (?, ?, ?, ?)`,
      m.visit_id, m.chat_id, m.message_id, m.rendered);
  }

  forgetStatusMessage(visitId: string): void {
    this.sql.exec("DELETE FROM status_messages WHERE visit_id = ?", visitId);
  }

  // Housekeeping

  /** False if Telegram has already delivered this update. */
  claimUpdate(id: number, now: number): boolean {
    return this.sql.exec(
      "INSERT OR IGNORE INTO updates (id, seen_at) VALUES (?, ?)", id, now).rowsWritten > 0;
  }

  prune(updatesBefore: number, visitsBefore: string): void {
    this.sql.exec("DELETE FROM updates WHERE seen_at < ?", updatesBefore);
    this.sql.exec("DELETE FROM answers WHERE visit_id < ?", visitsBefore);
    this.sql.exec("DELETE FROM prompts WHERE visit_id < ?", visitsBefore);
    this.sql.exec("DELETE FROM eaters WHERE visit_id < ?", visitsBefore);
    this.sql.exec("DELETE FROM visits WHERE id < ?", visitsBefore);
  }
}
