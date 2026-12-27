import { describe, expect, it } from "vitest";
import { ASHA, copy, GROUP, inWorld, JOIN_CODE, KABIR, labels, MEERA, RAVI, STRANGER } from "./helpers";

const DAY = "2026-01-31";
const at = (time: string) => `${DAY}T${time}`;

describe("joining", () => {
  it("needs the right code, and ignores everyone else completely", () =>
    inWorld(at("16:00"), async (w) => {
      await w.say(STRANGER, "/start");
      await w.say(STRANGER, "/start WrongCode99");
      await w.say(STRANGER, "/status");
      await w.say(STRANGER, `/start ${JOIN_CODE}`, GROUP);
      expect(w.tg.calls).toEqual([]);
      expect(w.store.members()).toEqual([]);
    }));

  it("stops at four members", () =>
    inWorld(at("16:00"), async (w) => {
      await w.join(ASHA, RAVI, MEERA, KABIR);
      const calls = w.tg.calls.length;
      await w.join(STRANGER);
      expect(w.store.members().map((m) => m.name)).toEqual(["Asha", "Ravi", "Meera", "Kabir"]);
      expect(w.tg.calls.length).toBe(calls);
    }));

  it("keeps one entry per person and follows name changes", () =>
    inWorld(at("16:00"), async (w) => {
      await w.join(ASHA, ASHA);
      await w.say({ ...ASHA, first_name: "Asha K" }, "/status");
      expect(w.store.members().map((m) => m.name)).toEqual(["Asha K"]);
    }));

  it("does not ask again right after someone joins mid-visit", () =>
    inWorld(at("08:10"), async (w) => {
      await w.join(ASHA);
      const sent = w.tg.sentTo(ASHA.id);
      await w.run(at("08:10"), at("08:40"));
      expect(w.tg.sentTo(ASHA.id)).toBe(sent);
      await w.tick(at("08:45"));
      expect(w.tg.sentTo(ASHA.id)).toBe(sent + 1);
    }));

  it("/leave frees a place", () =>
    inWorld(at("18:00"), async (w) => {
      await w.join(ASHA, RAVI, MEERA, KABIR);
      await w.say(KABIR, "/leave");
      await w.join(STRANGER);
      expect(w.store.members().map((m) => m.name)).toEqual(["Asha", "Ravi", "Meera", "Stranger"]);
    }));
});

describe("questions and reminders", () => {
  it("over a whole day, sends each one exactly once, at the right times", () =>
    inWorld("2026-01-30T16:00", async (w) => {
      await w.join(ASHA);
      await w.tick("2026-01-30T23:00");
      const seen: string[] = [];
      for (let m = 0; m < 24 * 60; m += 5) {
        const time = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
        const before = w.tg.sentTo(ASHA.id);
        await w.tick(at(time));
        await w.tick(at(time)); // a duplicate cron run
        for (let i = before; i < w.tg.sentTo(ASHA.id); i++) seen.push(time);
      }
      expect(seen).toEqual(["00:00", "08:00", "08:45", "17:00", "19:00", "19:40"]);
    }));

  it("only reminds people who have not answered", () =>
    inWorld(at("16:00"), async (w) => {
      await w.join(ASHA, RAVI);
      await w.tick(at("17:00"));
      await w.press(ASHA, w.tg.last(ASHA.id), "Not eating");
      const [asha, ravi] = [w.tg.sentTo(ASHA.id), w.tg.sentTo(RAVI.id)];
      await w.run(at("17:05"), at("22:55"));
      expect(w.tg.sentTo(ASHA.id)).toBe(asha);
      expect(w.tg.sentTo(RAVI.id)).toBe(ravi + 2);
    }));

  it("sends one message, not a backlog, after cron was down", () =>
    inWorld(at("16:00"), async (w) => {
      await w.join(ASHA);
      const sent = w.tg.sentTo(ASHA.id);
      await w.run(at("19:42"), at("20:30"));
      expect(w.tg.sentTo(ASHA.id)).toBe(sent + 1);
    }));

  it("retries only when Telegram certainly did not deliver", () =>
    inWorld(at("16:00"), async (w) => {
      await w.join(ASHA, RAVI);
      const attempts = (id: number) => w.tg.sentTo(id);
      const [asha, ravi] = [attempts(ASHA.id), attempts(RAVI.id)];
      w.tg.fail = (method, p) => method !== "sendMessage" ? undefined
        : p.chat_id === ASHA.id ? { ok: false, code: 429, description: "Too Many Requests" }
        : { ok: false, code: null, description: "timeout" };
      await w.tick(at("17:00"));
      w.tg.fail = () => undefined;
      await w.run(at("17:05"), at("17:30"));
      expect(attempts(ASHA.id)).toBe(asha + 2); // refused, then sent once
      expect(attempts(RAVI.id)).toBe(ravi + 1); // may have arrived, so never repeated
    }));
});

describe("answers", () => {
  it("can be changed, and the group count follows live in one message", () =>
    inWorld(at("16:00"), async (w) => {
      await w.join(ASHA, RAVI);
      await w.say(ASHA, "/linkgroup", GROUP);
      await w.tick(at("17:00"));
      expect(w.tg.last(GROUP).text).toContain("<b>Dinner: 2</b>");
      expect(w.tg.last(GROUP).text).toContain("No reply (counted as eating): Asha, Ravi");

      await w.press(ASHA, w.tg.last(ASHA.id), "Not eating");
      expect(w.tg.last(GROUP).text).toContain("<b>Dinner: 1</b>");
      expect(w.tg.last(GROUP).text).toContain("❌ Not eating: Asha");

      await w.press(ASHA, w.tg.last(ASHA.id), "✅ Eating");
      expect(w.tg.last(GROUP).text).toContain("<b>Dinner: 2</b>");
      expect(w.tg.last(ASHA.id).text).toContain("Your answer: <b>Eating</b>");
      expect(w.tg.in(GROUP)).toHaveLength(1);
    }));

  it("can be given from the group message too", () =>
    inWorld(at("09:00"), async (w) => {
      await w.join(ASHA, RAVI);
      await w.say(ASHA, "/linkgroup", GROUP);
      await w.press(RAVI, w.tg.last(GROUP), "Lunch only");
      expect(w.tg.last(GROUP).text).toContain("<b>Breakfast: 1</b>\n<b>Lunch: 2</b>");
    }));

  it("from non-members change nothing", () =>
    inWorld(at("18:00"), async (w) => {
      await w.join(ASHA);
      await w.say(ASHA, "/linkgroup", GROUP);
      const calls = w.tg.calls.length;
      for (const label of ["Not eating", "Cooking done"]) await w.press(STRANGER, w.tg.last(GROUP), label);
      await w.say(STRANGER, "/linkgroup", -2002);
      expect(w.tg.calls.length).toBe(calls);
      expect(w.store.groupId).toBe(GROUP);
    }));
});

describe("cooking done", () => {
  it("asks first, then closes, shows who pressed it, and opens the next visit", () =>
    inWorld(at("18:00"), async (w) => {
      await w.join(ASHA, RAVI);
      await w.say(ASHA, "/linkgroup", GROUP);
      w.now += 3 * 3_600_000; // 21:00
      const dinner = w.tg.last(GROUP);

      await w.press(RAVI, dinner, "Cooking done");
      expect(labels(dinner)).toEqual(["Yes, dinner is done", "No, go back"]);
      await w.press(RAVI, dinner, "No, go back");
      expect(labels(dinner)).toContain("👩‍🍳 Cooking done");
      expect(dinner.text).not.toContain("Marked by");

      await w.press(RAVI, dinner, "Cooking done");
      await w.press(RAVI, dinner, "Yes");
      expect(dinner.text).toContain("Marked by Ravi at 9:00 PM");
      expect(dinner.buttons).toEqual([]);

      const next = w.tg.last(GROUP);
      expect(next.id).not.toBe(dinner.id);
      expect(next.text).toContain("Breakfast + lunch, Sun 1 Feb");
      expect(labels(next)).not.toContain("👩‍🍳 Cooking done"); // can't close tomorrow tonight
    }));

  it("does not send the next question early, and skips people who answered early", () =>
    inWorld(at("20:30"), async (w) => {
      await w.join(ASHA, RAVI);
      await w.say(ASHA, "/status");
      await w.press(ASHA, w.tg.last(ASHA.id), "Cooking done");
      await w.press(ASHA, w.tg.last(ASHA.id), "Yes");
      await w.say(ASHA, "/status");
      await w.press(ASHA, w.tg.last(ASHA.id), "Neither");
      const [asha, ravi] = [w.tg.sentTo(ASHA.id), w.tg.sentTo(RAVI.id)];
      await w.run(at("20:35"), at("23:55"));
      expect([w.tg.sentTo(ASHA.id), w.tg.sentTo(RAVI.id)]).toEqual([asha, ravi]);
      await w.tick("2026-02-01T00:00");
      expect([w.tg.sentTo(ASHA.id), w.tg.sentTo(RAVI.id)]).toEqual([asha, ravi + 1]);
    }));

  it("confirmation expires after two minutes", () =>
    inWorld(at("20:00"), async (w) => {
      await w.join(ASHA);
      await w.say(ASHA, "/linkgroup", GROUP);
      const message = w.tg.last(GROUP);
      await w.press(ASHA, message, "Cooking done");
      const confirm = copy(message);
      w.now += 3 * 60_000;
      await w.press(ASHA, confirm, "Yes");
      expect(message.text).not.toContain("Marked by");
      expect(labels(message)).toContain("👩‍🍳 Cooking done");
    }));

  it.each([["11:55", "12:00", "12:00 PM"], ["22:55", "23:00", "11:00 PM"]])(
    "closes by itself: open at %s, closed at %s", (before, close, shown) =>
      inWorld(at("09:00"), async (w) => {
        await w.join(ASHA);
        await w.say(ASHA, "/linkgroup", GROUP);
        await w.run(at("09:00"), at(before));
        const message = w.tg.last(GROUP);
        expect(message.text).not.toContain("Closed");
        await w.tick(at(close));
        expect(message.text).toContain(`Closed automatically at ${shown}`);
        expect(message.buttons).toEqual([]);
      }));
});

describe("old buttons", () => {
  it("never change a newer meal, even before cron has closed the old one", () =>
    inWorld(at("09:00"), async (w) => {
      await w.join(ASHA);
      await w.say(ASHA, "/linkgroup", GROUP);
      const oldPrivate = copy(w.tg.last(ASHA.id));
      const oldGroup = copy(w.tg.last(GROUP));
      w.now += 3 * 3_600_000; // 12:00 exactly, cron has not run yet

      await w.press(ASHA, oldPrivate, "Neither");
      await w.press(ASHA, oldGroup, "Both");
      await w.press(ASHA, oldGroup, "Cooking done");
      await w.pressData(ASHA, oldGroup, `y:${DAY}-1:${w.now}`);

      expect(w.tg.toasts()).toHaveLength(4);
      expect(new Set(w.tg.toasts())).toEqual(new Set(["That meal is already closed. Nothing was changed."]));
      expect(w.store.openVisitId()).toBe(`${DAY}-2`);
      expect(w.store.replies(`${DAY}-1`)[0]!.choice).toBeNull();
      expect(w.store.replies(`${DAY}-2`)[0]!.choice).toBeNull();
      expect(w.tg.last(ASHA.id).buttons).toEqual([]);
    }));

  it("a second press on “Yes” does not close the next visit", () =>
    inWorld(at("09:30"), async (w) => {
      await w.join(ASHA, RAVI);
      await w.say(ASHA, "/linkgroup", GROUP);
      await w.press(ASHA, w.tg.last(GROUP), "Cooking done");
      const confirm = copy(w.tg.last(GROUP));
      await w.press(ASHA, confirm, "Yes");
      await w.press(RAVI, confirm, "Yes");
      expect(w.store.openVisitId()).toBe(`${DAY}-2`);
      expect(w.store.visit(`${DAY}-1`)!.closed_by).toBe("Asha");
    }));

  it("ignores made-up button data", () =>
    inWorld(at("18:00"), async (w) => {
      await w.join(ASHA);
      for (const data of ["", "a", `a:${DAY}-2:both`, `a:${DAY}-7:eating`, `y:${DAY}-2:`, "zzz"]) {
        await w.pressData(ASHA, w.tg.last(ASHA.id), data);
      }
      expect(w.store.replies(`${DAY}-2`)[0]!.choice).toBeNull();
      expect(w.store.openVisitId()).toBe(`${DAY}-2`);
    }));
});

describe("group status", () => {
  it("/status moves the message down and keeps just one", () =>
    inWorld(at("18:00"), async (w) => {
      await w.join(ASHA);
      await w.say(ASHA, "/linkgroup", GROUP);
      const first = w.tg.last(GROUP).id;
      await w.say(ASHA, "/status@some_bot", GROUP);
      expect(w.tg.in(GROUP)).toHaveLength(1);
      expect(w.tg.last(GROUP).id).toBeGreaterThan(first);
    }));

  it("catches up on the next cron run if an edit failed", () =>
    inWorld(at("18:00"), async (w) => {
      await w.join(ASHA);
      await w.say(ASHA, "/linkgroup", GROUP);
      w.tg.fail = (m) => m === "editMessageText" ? { ok: false, code: 429, description: "Too Many Requests" } : undefined;
      await w.press(ASHA, w.tg.last(GROUP), "Not eating");
      expect(w.tg.last(GROUP).text).toContain("Dinner: 1");
      w.tg.fail = () => undefined;
      await w.tick(at("18:05"));
      expect(w.tg.last(GROUP).text).toContain("Dinner: 0");
      expect(w.tg.in(GROUP)).toHaveLength(1);
    }));

  it("sends a new message if someone deleted it", () =>
    inWorld(at("18:00"), async (w) => {
      await w.join(ASHA);
      await w.say(ASHA, "/linkgroup", GROUP);
      const old = copy(w.tg.last(GROUP));
      w.tg.chats = w.tg.chats.filter((m) => m.chat !== GROUP);
      await w.press(ASHA, old, "Not eating");
      expect(w.tg.last(GROUP).text).toContain("Dinner: 0");
    }));

  it("follows the group when it becomes a supergroup", () =>
    inWorld(at("18:00"), async (w) => {
      await w.join(ASHA);
      await w.say(ASHA, "/linkgroup", GROUP);
      await w.migrate(GROUP, -2002);
      expect(w.store.groupId).toBe(-2002);
      expect(w.tg.in(-2002)).toHaveLength(1);
    }));

  it("makes no Telegram calls when nothing changed", () =>
    inWorld(at("18:00"), async (w) => {
      await w.join(ASHA);
      await w.say(ASHA, "/linkgroup", GROUP);
      const calls = w.tg.calls.length;
      await w.run(at("18:05"), at("18:55"));
      expect(w.tg.calls.length).toBe(calls);
    }));
});

it("handles an update once if Telegram delivers it twice", () =>
  inWorld(at("18:00"), async (w) => {
    await w.join(ASHA);
    const sent = w.tg.sentTo(ASHA.id);
    await w.say(ASHA, "/status", ASHA.id, 777);
    await w.say(ASHA, "/status", ASHA.id, 777);
    expect(w.tg.sentTo(ASHA.id)).toBe(sent + 1);
  }));
