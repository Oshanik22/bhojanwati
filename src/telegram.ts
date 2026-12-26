/** A minimal Telegram Bot API client, with only the types this bot uses. */

export interface User {
  id: number;
  first_name: string;
  is_bot?: boolean;
}

export interface Message {
  message_id: number;
  chat: { id: number; type: string };
  from?: User;
  text?: string;
  migrate_to_chat_id?: number;
}

export interface CallbackQuery {
  id: string;
  from: User;
  message?: Message;
  data?: string;
}

export interface Update {
  update_id: number;
  message?: Message;
  callback_query?: CallbackQuery;
}

export type Keyboard = { text: string; callback_data: string }[][];

export type Result<T = unknown> =
  | { ok: true; result: T }
  /** `code` is null if there was no answer, so the call may have worked. */
  | { ok: false; code: number | null; description: string; migrateTo?: number };

export interface Telegram {
  call<T = unknown>(method: string, params?: Record<string, unknown>): Promise<Result<T>>;
}

interface ApiResponse<T> {
  ok: boolean;
  result: T;
  error_code?: number;
  description?: string;
  parameters?: { migrate_to_chat_id?: number };
}

export class TelegramClient implements Telegram {
  constructor(private readonly token: string) {}

  async call<T>(method: string, params: Record<string, unknown> = {}): Promise<Result<T>> {
    let failure: Extract<Result<T>, { ok: false }>;
    try {
      const response = await fetch(`https://api.telegram.org/bot${this.token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(params),
        signal: AbortSignal.timeout(10_000),
      });
      const body = await response.json<ApiResponse<T>>();
      if (body.ok) return { ok: true, result: body.result };
      failure = {
        ok: false,
        code: body.error_code ?? response.status,
        description: body.description ?? "Unknown error",
        migrateTo: body.parameters?.migrate_to_chat_id,
      };
    } catch {
      // The error is not logged because it could contain the URL, and so the token.
      failure = { ok: false, code: null, description: "No response from Telegram" };
    }
    console.warn(`Telegram ${method} failed: ${failure.code} ${failure.description}`);
    return failure;
  }
}
