import { describe, expect, it } from "vitest";
import { VISITS } from "../src/config";
import { tally } from "../src/meals";
import { decodeAction, encodeAction, statusText } from "../src/messages";
import { parseVisit } from "../src/schedule";

const reply = (name: string, choice: string | null, guests = 0, away = false) => ({ name, choice, guests, away });
const [morning, evening] = [VISITS[0]!, VISITS[1]!];

describe("tally", () => {
  it("counts each meal separately", () => {
    const result = tally(morning, [
      reply("Asha", "both"), reply("Ravi", "breakfast"),
      reply("Meera", "lunch"), reply("Kabir", "neither"),
    ]);
    expect(result.totals).toEqual([{ meal: "breakfast", count: 2 }, { meal: "lunch", count: 2 }]);
    expect(result.noReply).toEqual([]);
  });

  it("counts no reply as eating, and lists it apart", () => {
    const result = tally(evening, [reply("Asha", "not"), reply("Ravi", null)]);
    expect(result.totals).toEqual([{ meal: "dinner", count: 1 }]);
    expect(result.noReply).toEqual(["Ravi"]);
  });

  it("gives guests the same meals as their host", () => {
    const result = tally(morning, [reply("Asha", "lunch", 2), reply("Ravi", "both")]);
    expect(result.totals).toEqual([{ meal: "breakfast", count: 1 }, { meal: "lunch", count: 4 }]);
    expect(result.groups.flatMap((g) => g.names)).toEqual(["Ravi", "Asha +2"]);
  });

  it("does not count away people, even without a reply", () => {
    const result = tally(evening, [reply("Asha", null, 0, true), reply("Ravi", null)]);
    expect(result.totals).toEqual([{ meal: "dinner", count: 1 }]);
    expect(result.away).toEqual(["Asha"]);
    expect(result.noReply).toEqual(["Ravi"]);
  });
});

describe("status text", () => {
  const visit = parseVisit("2026-01-31-2")!;

  it("shows totals first, then people", () => {
    expect(statusText(visit, undefined, [
      reply("Asha", "eating"), reply("Ravi", "not"), reply("Meera", null),
    ])).toBe([
      "🍽 <b>Dinner, Sat 31 Jan</b>", "", "<b>Dinner: 2</b>", "",
      "✅ Eating: Asha", "❌ Not eating: Ravi", "❔ No reply (counted as eating): Meera",
    ].join("\n"));
  });

  it("escapes names and tells apart people with the same name", () => {
    const text = statusText(visit, undefined, [reply("<b>", "eating"), reply("<b>", "eating")]);
    expect(text).toContain("Eating: &lt;b&gt;, &lt;b&gt; (2)");
  });
});

it("button data survives a round trip within Telegram's 64 bytes", () => {
  const visitId = "2026-01-31-1";
  for (const action of [
    { type: "answer", visitId, choice: "breakfast" }, { type: "done", visitId },
    { type: "confirm", visitId, askedAt: 1769830000000 }, { type: "cancel", visitId }, { type: "refresh", visitId },
    { type: "guest", visitId, change: 1 }, { type: "guest", visitId, change: -1 },
    { type: "eaten", visitId, meal: "breakfast", state: "skipping" },
    { type: "eaten", visitId, meal: "lunch", state: null },
    { type: "noCook", visitId, on: true }, { type: "noCook", visitId, on: false },
  ] as const) {
    const data = encodeAction(action);
    expect(data.length).toBeLessThanOrEqual(64);
    expect(decodeAction(data)).toEqual(action);
  }
  expect(decodeAction("nonsense")).toBeNull();
});
