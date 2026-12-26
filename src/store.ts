/** All reads and writes to the Durable Object's SQLite database. */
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
}

export interface StatusMessage {
  visit_id: string;
  chat_id: number;
  message_id: number;
  /** What the message last showed, so unchanged messages are not edited. */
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
      CREATE TABLE IF NOT EXISTS updates (id INTEGER PRIMARY KEY, seen_at INTEGER NOT NULL);
    `);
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
    this.sql.exec("DELETE FROM answers WHERE member_id = ? AND visit_id = ?", id, openVisitId);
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

  answer(visitId: string, memberId: number, choice: string): void {
    this.sql.exec(
      "INSERT OR REPLACE INTO answers (visit_id, member_id, choice) VALUES (?, ?, ?)",
      visitId, memberId, choice);
  }

  replies(visitId: string): (Reply & Member)[] {
    return this.rows(
      `SELECT m.id, m.name, a.choice FROM members m
       LEFT JOIN answers a ON a.member_id = m.id AND a.visit_id = ?
       ORDER BY m.joined_at, m.id`,
      visitId);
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
    this.sql.exec("DELETE FROM visits WHERE id < ?", visitsBefore);
  }
}
