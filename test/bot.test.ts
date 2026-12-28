import { describe, expect, it } from "vitest";
import { Store } from "../src/store";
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
      await w.run(at("08:10"), at("08:55"));
      expect(w.tg.sentTo(ASHA.id)).toBe(sent);
      await w.tick(at("09:00"));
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
  it("over a whole day, sends one an hour, exactly once, silent only from 1 to 6 am", () =>
    inWorld("2026-01-30T16:00", async (w) => {
      await w.join(ASHA);
      const seen: string[] = [];
      for (let m = 22 * 60; m < 46 * 60; m += 5) {
        const time = `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
        const before = w.tg.calls.length;
        await w.tick(m < 24 * 60 ? `2026-01-30T${time}` : at(time));
        await w.tick(m < 24 * 60 ? `2026-01-30T${time}` : at(time)); // a duplicate cron run
        for (const c of w.tg.calls.slice(before)) {
          if (c.params.chat_id === ASHA.id && !c.params.text.includes("eaten")) seen.push(time + (c.params.disable_notification ? " silent" : ""));
        }
      }
      expect(seen).toEqual([
        "22:00", "23:00", "00:00", "01:00 silent", "02:00 silent", "03:00 silent", "04:00 silent",
        "05:00 silent", "06:00 silent", "07:00", "08:00", "09:00", "10:00", "11:00",
        "17:00", "18:00", "19:00", "20:00", "21:00",
      ]);
    }));

  it("only reminds people who have not answered", () =>
    inWorld(at("16:00"), async (w) => {
      await w.join(ASHA, RAVI);
      await w.tick(at("17:00"));
      await w.press(ASHA, w.tg.last(ASHA.id), "Not eating");
      const [asha, ravi] = [w.tg.sentTo(ASHA.id), w.tg.sentTo(RAVI.id)];
      await w.run(at("17:05"), at("21:55"));
      expect(w.tg.sentTo(ASHA.id)).toBe(asha);
      expect(w.tg.sentTo(RAVI.id)).toBe(ravi + 4);
    }));

  it("sends one message, not a backlog, after cron was down", () =>
    inWorld(at("16:00"), async (w) => {
      await w.join(ASHA);
      const sent = w.tg.sentTo(ASHA.id);
      await w.run(at("19:42"), at("19:55"));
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
      expect(w.tg.live(GROUP).text).toContain("<b>Dinner: 2</b>");
      expect(w.tg.live(GROUP).text).toContain("No reply (counted as eating): Asha, Ravi");

      await w.press(ASHA, w.tg.last(ASHA.id), "Not eating");
      expect(w.tg.live(GROUP).text).toContain("<b>Dinner: 1</b>");
      expect(w.tg.live(GROUP).text).toContain("❌ Not eating: Asha");

      await w.press(ASHA, w.tg.last(ASHA.id), "✅ Eating");
      expect(w.tg.live(GROUP).text).toContain("<b>Dinner: 2</b>");
      expect(w.tg.last(ASHA.id).text).toContain("Your answer: <b>Eating</b>");
      expect(w.tg.in(GROUP).filter((m) => m.text.startsWith("🍽"))).toHaveLength(1);
    }));

  it("tells the group about every change, but not first answers or repeats", () =>
    inWorld(at("18:00"), async (w) => {
      await w.join(ASHA, RAVI);
      await w.say(ASHA, "/linkgroup", GROUP);
      await w.press(ASHA, w.tg.live(GROUP), "✅ Eating");
      await w.press(ASHA, w.tg.live(GROUP), "✅ Eating");
      expect(w.tg.news(GROUP)).toEqual([]);
      await w.press(ASHA, w.tg.live(GROUP), "Not eating");
      expect(w.tg.news(GROUP)).toEqual([
        "🔔 <b>Dinner, Sat 31 Jan</b>\nAsha changed from Eating to Not eating.\nDinner: 1"]);
      expect(w.tg.calls.at(-1)!.params.disable_notification).toBe(false);
    }));

  it("can be given from the group message too", () =>
    inWorld(at("09:00"), async (w) => {
      await w.join(ASHA, RAVI);
      await w.say(ASHA, "/linkgroup", GROUP);
      await w.press(RAVI, w.tg.live(GROUP), "Lunch only");
      expect(w.tg.live(GROUP).text).toContain("<b>Breakfast: 1</b>\n<b>Lunch: 2</b>");
    }));

  it("from non-members change nothing", () =>
    inWorld(at("18:00"), async (w) => {
      await w.join(ASHA);
      await w.say(ASHA, "/linkgroup", GROUP);
      const calls = w.tg.calls.length;
      for (const label of ["Not eating", "Cooking done"]) await w.press(STRANGER, w.tg.live(GROUP), label);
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
      const dinner = w.tg.live(GROUP);

      await w.press(RAVI, dinner, "Cooking done");
      expect(labels(dinner)).toEqual(["Yes, dinner is done", "No, go back"]);
      await w.press(RAVI, dinner, "No, go back");
      expect(labels(dinner)).toContain("👩‍🍳 Cooking done");
      expect(dinner.text).not.toContain("Marked by");

      await w.press(RAVI, dinner, "Cooking done");
      await w.press(RAVI, dinner, "Yes");
      expect(dinner.text).toContain("Marked by Ravi at 9:00 PM");
      expect(dinner.buttons).toEqual([]);

      const next = w.tg.live(GROUP);
      expect(next.id).not.toBe(dinner.id);
      expect(next.text).toContain("Breakfast + lunch, Sun 1 Feb");
      expect(labels(next)).not.toContain("👩‍🍳 Cooking done"); // can't close tomorrow tonight
      await w.tick(at("22:00")); // even though its question has now gone out
      expect(labels(next)).not.toContain("👩‍🍳 Cooking done");
      await w.tick("2026-02-01T00:00");
      expect(labels(next)).toContain("👩‍🍳 Cooking done");
    }));

  it("does not send the next question early, and skips people who answered early", () =>
    inWorld(at("20:30"), async (w) => {
      await w.join(ASHA, RAVI);
      await w.say(ASHA, "/status");
      await w.press(ASHA, w.tg.last(ASHA.id), "Cooking done");
      await w.press(ASHA, w.tg.last(ASHA.id), "Yes");
      await w.say(ASHA, "/status");
      await w.press(ASHA, w.tg.last(ASHA.id), "Neither");
      const questions = (id: number) => w.tg.in(id).filter((m) => m.text.includes("Are you eating?")).length;
      const [asha, ravi] = [questions(ASHA.id), questions(RAVI.id)];
      await w.run(at("20:35"), at("21:55"));
      expect([questions(ASHA.id), questions(RAVI.id)]).toEqual([asha, ravi]);
      await w.tick(at("22:00"));
      expect([questions(ASHA.id), questions(RAVI.id)]).toEqual([asha, ravi + 1]);
    }));

  it("confirmation expires after two minutes", () =>
    inWorld(at("20:00"), async (w) => {
      await w.join(ASHA);
      await w.say(ASHA, "/linkgroup", GROUP);
      const message = w.tg.live(GROUP);
      await w.press(ASHA, message, "Cooking done");
      const confirm = copy(message);
      w.now += 3 * 60_000;
      await w.press(ASHA, confirm, "Yes");
      expect(message.text).not.toContain("Marked by");
      expect(labels(message)).toContain("👩‍🍳 Cooking done");
    }));

  it.each([["11:55", "12:00", "12:00 PM"], ["21:55", "22:00", "10:00 PM"]])(
    "closes by itself: open at %s, closed at %s", (before, close, shown) =>
      inWorld(at("09:00"), async (w) => {
        await w.join(ASHA);
        await w.say(ASHA, "/linkgroup", GROUP);
        await w.run(at("09:00"), at(before));
        const message = w.tg.live(GROUP);
        expect(message.text).not.toContain("Closed");
        await w.tick(at(close));
        expect(message.text).toContain(`Closed automatically at ${shown}`);
        expect(message.buttons).toEqual([]);
      }));
});

describe("guests", () => {
  it("add to the count, need a host who is eating, and leave with them", () =>
    inWorld(at("18:00"), async (w) => {
      await w.join(ASHA, RAVI);
      await w.say(ASHA, "/linkgroup", GROUP);
      const group = w.tg.live(GROUP);
      await w.press(ASHA, group, "➕ Guest");
      expect(w.tg.toasts().at(-1)).toContain("first choose a meal for yourself");

      await w.press(ASHA, group, "✅ Eating");
      await w.press(ASHA, group, "➕ Guest");
      await w.press(ASHA, group, "➕ Guest");
      expect(group.text).toContain("Dinner: 4");
      expect(group.text).toContain("Eating: Asha +2");
      expect(w.tg.news(GROUP).at(-1)).toContain("Asha has 2 guests.\nDinner: 4");

      await w.press(ASHA, group, "➖ Guest");
      expect(group.text).toContain("Dinner: 3");
      await w.press(ASHA, group, "Not eating");
      expect(group.text).toContain("Dinner: 1");
      await w.press(ASHA, group, "✅ Eating");
      expect(group.text).toContain("Dinner: 2");
    }));

  it("do not carry over to the next visit, or go below zero", () =>
    inWorld(at("09:00"), async (w) => {
      await w.join(ASHA);
      await w.say(ASHA, "/status");
      await w.press(ASHA, w.tg.last(ASHA.id), "Both");
      await w.press(ASHA, w.tg.last(ASHA.id), "➖ Guest");
      expect(w.store.replies(`${DAY}-1`)[0]!.guests).toBe(0);
      await w.press(ASHA, w.tg.last(ASHA.id), "➕ Guest");
      await w.tick(at("12:00"));
      expect(w.store.replies(`${DAY}-2`)[0]!.guests).toBe(0);
    }));
});

describe("away", () => {
  it("counts as not eating, stops questions across visits, and /back undoes it", () =>
    inWorld(at("16:00"), async (w) => {
      await w.join(ASHA, RAVI);
      await w.say(ASHA, "/linkgroup", GROUP);
      await w.say(RAVI, "/away");
      expect(w.tg.live(GROUP).text).toContain("Dinner: 1");
      expect(w.tg.live(GROUP).text).toContain("Away (not eating): Ravi");
      expect(w.tg.news(GROUP).at(-1)).toContain("Ravi is away.");

      const sent = w.tg.sentTo(RAVI.id);
      await w.run(at("16:05"), "2026-02-01T18:55");
      expect(w.tg.sentTo(RAVI.id)).toBe(sent);
      expect(w.tg.live(GROUP).text).toContain("Dinner, Sun 1 Feb");
      expect(w.tg.live(GROUP).text).toContain("Away (not eating): Ravi");

      await w.say(RAVI, "/back");
      expect(w.tg.live(GROUP).text).toContain("Dinner: 2");
      await w.tick("2026-02-01T19:00");
      expect(w.tg.sentTo(RAVI.id)).toBe(sent + 2); // the /back status, then the 7 pm reminder
    }));

  it("ends when they tap an answer", () =>
    inWorld(at("18:00"), async (w) => {
      await w.join(ASHA);
      await w.say(ASHA, "/linkgroup", GROUP);
      await w.say(ASHA, "/away");
      await w.press(ASHA, w.tg.live(GROUP), "✅ Eating");
      expect(w.tg.live(GROUP).text).toContain("Dinner: 1");
      expect(w.tg.news(GROUP).at(-1)).toContain("Asha is back: Eating.");
    }));
});

describe("no cook", () => {
  it("stops reminders for that visit only, refuses answers, and tells the group", () =>
    inWorld(at("16:00"), async (w) => {
      await w.join(ASHA, RAVI);
      await w.say(ASHA, "/linkgroup", GROUP);
      const old = copy(w.tg.live(GROUP));
      await w.press(ASHA, old, "No cook");
      expect(w.tg.live(GROUP).text).toContain("No cook.</b> Marked by Asha");
      expect(labels(w.tg.live(GROUP))).toEqual(["↩️ Cook is coming after all"]);
      expect(w.tg.news(GROUP).at(-1)).toContain("Asha says the cook isn't coming.");

      await w.press(RAVI, old, "✅ Eating");
      expect(w.tg.toasts().at(-1)).toContain("Nothing was changed");
      expect(w.store.replies(`${DAY}-2`)[1]!.choice).toBeNull();

      const sent = w.tg.sentTo(RAVI.id);
      await w.run(at("16:05"), at("21:55"));
      expect(w.tg.sentTo(RAVI.id)).toBe(sent);
      await w.tick(at("22:00"));
      expect(w.tg.sentTo(RAVI.id)).toBe(sent + 1);
    }));

  it("can be undone, and reminders resume", () =>
    inWorld(at("17:30"), async (w) => {
      await w.join(ASHA);
      await w.say(ASHA, "/linkgroup", GROUP);
      await w.press(ASHA, w.tg.live(GROUP), "No cook");
      await w.press(ASHA, w.tg.live(GROUP), "coming after all");
      expect(w.tg.live(GROUP).text).toContain("Dinner: 1");
      const sent = w.tg.sentTo(ASHA.id);
      await w.tick(at("18:00"));
      expect(w.tg.sentTo(ASHA.id)).toBe(sent + 1);
    }));
});

describe("have you eaten", () => {
  /** Morning visit done at 9:30. Asha eats both, Ravi lunch only, Meera neither, Kabir never replied. */
  const morningDone = (test: (w: import("./helpers").World) => Promise<void>) =>
    inWorld(at("09:00"), async (w) => {
      await w.join(ASHA, RAVI, MEERA, KABIR);
      await w.say(ASHA, "/linkgroup", GROUP);
      const live = w.tg.live(GROUP);
      await w.press(ASHA, live, "Both");
      await w.press(RAVI, live, "Lunch only");
      await w.press(MEERA, live, "Neither");
      await w.tick(at("09:30"));
      await w.press(ASHA, live, "Cooking done");
      await w.press(ASHA, live, "Yes");
      await test(w);
    });
  const list = (w: import("./helpers").World, meal: string) =>
    w.tg.in(GROUP).filter((m) => m.text.includes(`${meal}, Sat 31 Jan: who has eaten`));
  const asks = (w: import("./helpers").World, id: number) =>
    w.tg.in(id).filter((m) => m.text.includes("ave you eaten")).map((m) => m.text);

  it("asks only people counted for the meal, twice at most, starting at the right time", () =>
    morningDone(async (w) => {
      await w.run(at("09:35"), at("09:55"));
      expect(asks(w, ASHA.id)).toEqual([]);
      await w.tick(at("10:00"));
      expect(asks(w, ASHA.id)).toEqual(["🍛 Have you eaten breakfast?"]);
      await w.run(at("10:05"), at("16:55"));
      const breakfast = ["🍛 Have you eaten breakfast?", "⏰ Reminder: have you eaten breakfast?"];
      const lunch = ["🍛 Have you eaten lunch?", "⏰ Reminder: have you eaten lunch?"];
      expect(asks(w, ASHA.id)).toEqual([...breakfast, ...lunch]);
      expect(asks(w, RAVI.id)).toEqual(lunch);
      expect(asks(w, MEERA.id)).toEqual([]);
      expect(asks(w, KABIR.id)).toEqual([...breakfast, ...lunch]);
    }));

  it("stops asking once answered, but still reminds after “Not yet”", () =>
    morningDone(async (w) => {
      await w.tick(at("10:00"));
      await w.press(ASHA, w.tg.last(ASHA.id), "Eaten");
      await w.press(KABIR, w.tg.last(KABIR.id), "Not yet");
      expect(w.tg.last(ASHA.id).text).toContain("Your answer: <b>Eaten</b>");
      const [asha, kabir] = [w.tg.sentTo(ASHA.id), w.tg.sentTo(KABIR.id)];
      await w.tick(at("11:00"));
      expect([w.tg.sentTo(ASHA.id), w.tg.sentTo(KABIR.id)]).toEqual([asha, kabir + 1]);
    }));

  it("keeps one silent live list per meal in the group", () =>
    morningDone(async (w) => {
      await w.tick(at("14:00"));
      expect(list(w, "Lunch")[0]!.text).toContain("⏳ Not yet: Asha, Ravi, Kabir");
      const news = w.tg.news(GROUP).length;
      await w.press(ASHA, list(w, "Lunch")[0]!, "Eaten");
      await w.press(RAVI, list(w, "Lunch")[0]!, "Skipping");
      expect(list(w, "Lunch")).toHaveLength(1);
      expect(list(w, "Lunch")[0]!.text.split("\n").slice(1)).toEqual(
        ["✅ Eaten: Asha", "⏳ Not yet: Kabir", "🆓 Skipping, share is free: Ravi"]);
      expect(list(w, "Breakfast")[0]!.text).toContain("⏳ Not yet: Asha, Kabir");
      expect(w.tg.news(GROUP)).toHaveLength(news);
      const sends = w.tg.calls.filter((c) => c.method === "sendMessage" && c.params.text.includes("who has eaten") && c.params.chat_id === GROUP);
      expect(sends.every((c) => c.params.disable_notification)).toBe(true);

      await w.say(ASHA, "/status", GROUP);
      expect(list(w, "Lunch")).toHaveLength(1);
      await w.say(MEERA, "/status");
      expect(w.tg.last(MEERA.id).text).toContain("✅ Eaten: Asha");
    }));

  it("lets someone who wasn't counted say they ate, and ignores strangers", () =>
    morningDone(async (w) => {
      await w.tick(at("14:00"));
      const lunch = list(w, "Lunch")[0]!;
      await w.press(MEERA, lunch, "Skipping");
      await w.press(STRANGER, lunch, "Eaten");
      expect(lunch.text).not.toMatch(/Meera|Stranger/);
      await w.press(MEERA, lunch, "Eaten");
      expect(lunch.text).toContain("✅ Eaten: Meera");
    }));

  it("runs beside the dinner question without touching it, then expires", () =>
    morningDone(async (w) => {
      await w.tick(at("14:00"));
      const lunch = list(w, "Lunch")[0]!;
      const old = copy(lunch);
      await w.tick(at("18:00"));
      await w.press(ASHA, lunch, "Eaten");
      expect(w.store.replies(`${DAY}-2`)[0]!.choice).toBeNull();
      await w.tick(at("21:30"));
      expect(lunch.buttons).toEqual([]);
      await w.press(KABIR, old, "Eaten");
      expect(w.tg.toasts().at(-1)).toContain("too late");
      expect(w.store.eaters(`${DAY}-1`, "lunch").find((e) => e.name === "Kabir")!.state).toBeNull();
    }));

  it("covers dinner after an automatic close, past midnight", () =>
    inWorld(at("18:00"), async (w) => {
      await w.join(ASHA);
      await w.run(at("18:05"), "2026-02-01T01:00");
      expect(asks(w, ASHA.id)).toEqual(["🍛 Have you eaten dinner?", "⏰ Reminder: have you eaten dinner?"]);
      await w.press(ASHA, w.tg.in(ASHA.id).findLast((m) => m.text.includes("eaten dinner"))!, "Eaten");
      expect(w.store.eaters(`${DAY}-2`, "dinner")[0]!.state).toBe("eaten");
    }));

  it("asks nobody when there was no cook, or while they are away", () =>
    inWorld(at("18:00"), async (w) => {
      await w.join(ASHA);
      await w.say(ASHA, "/linkgroup", GROUP);
      await w.press(ASHA, w.tg.live(GROUP), "No cook");
      await w.run(at("18:05"), at("23:55"));
      expect(asks(w, ASHA.id)).toEqual([]);
      await w.tick("2026-02-01T12:00"); // morning closes with Asha counted
      await w.say(ASHA, "/away");
      await w.run("2026-02-01T12:05", "2026-02-01T16:00");
      expect(asks(w, ASHA.id)).toEqual([]);
    }));
});

it("a closed meal's result does not change when members change later", () =>
  inWorld(at("20:00"), async (w) => {
    await w.join(ASHA, RAVI);
    await w.say(ASHA, "/status");
    const old = copy(w.tg.last(ASHA.id));
    await w.tick(at("22:00"));
    await w.say(RAVI, "/away");
    await w.press(ASHA, old, "✅ Eating");
    expect(w.tg.in(ASHA.id).find((m) => m.id === old.id)!.text).toContain("Dinner: 2");
  }));

it("upgrades a database made by the first version", () =>
  inWorld(at("18:00"), async (w) => {
    await w.join(ASHA);
    w.sql.exec("ALTER TABLE members DROP COLUMN away");
    w.sql.exec("ALTER TABLE answers DROP COLUMN guests");
    w.sql.exec("ALTER TABLE visits DROP COLUMN no_cook_by");
    w.sql.exec("ALTER TABLE visits DROP COLUMN summary");
    const upgraded = new Store(w.sql);
    expect(upgraded.replies(`${DAY}-2`)).toEqual([
      { id: ASHA.id, name: "Asha", choice: null, guests: 0, away: false }]);
    expect(upgraded.visit(`${DAY}-2`)).toMatchObject({ no_cook_by: null, summary: null });
  }));

describe("old buttons", () => {
  it("never change a newer meal, even before cron has closed the old one", () =>
    inWorld(at("09:00"), async (w) => {
      await w.join(ASHA);
      await w.say(ASHA, "/linkgroup", GROUP);
      const oldPrivate = copy(w.tg.last(ASHA.id));
      const oldGroup = copy(w.tg.live(GROUP));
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
      await w.press(ASHA, w.tg.live(GROUP), "Cooking done");
      const confirm = copy(w.tg.live(GROUP));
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
      const first = w.tg.live(GROUP).id;
      await w.say(ASHA, "/status@some_bot", GROUP);
      expect(w.tg.in(GROUP)).toHaveLength(1);
      expect(w.tg.live(GROUP).id).toBeGreaterThan(first);
    }));

  it("catches up on the next cron run if an edit failed", () =>
    inWorld(at("18:00"), async (w) => {
      await w.join(ASHA);
      await w.say(ASHA, "/linkgroup", GROUP);
      w.tg.fail = (m) => m === "editMessageText" ? { ok: false, code: 429, description: "Too Many Requests" } : undefined;
      await w.press(ASHA, w.tg.live(GROUP), "Not eating");
      expect(w.tg.live(GROUP).text).toContain("Dinner: 1");
      w.tg.fail = () => undefined;
      await w.tick(at("18:05"));
      expect(w.tg.live(GROUP).text).toContain("Dinner: 0");
      expect(w.tg.in(GROUP)).toHaveLength(1);
    }));

  it("sends a new message if someone deleted it", () =>
    inWorld(at("18:00"), async (w) => {
      await w.join(ASHA);
      await w.say(ASHA, "/linkgroup", GROUP);
      const old = copy(w.tg.live(GROUP));
      w.tg.chats = w.tg.chats.filter((m) => m.chat !== GROUP);
      await w.press(ASHA, old, "Not eating");
      expect(w.tg.live(GROUP).text).toContain("Dinner: 0");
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
