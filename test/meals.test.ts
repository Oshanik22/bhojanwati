import { describe, expect, it } from "vitest";
import { VISITS } from "../src/config";
import { tally } from "../src/meals";
import { decodeAction, encodeAction, statusText } from "../src/messages";
import { parseVisit } from "../src/schedule";

const [morning, evening] = [VISITS[0]!, VISITS[1]!];

describe("tally", () => {
  it("counts each meal separately", () => {
    const result = tally(morning, [
      { name: "Asha", choice: "both" }, { name: "Ravi", choice: "breakfast" },
      { name: "Meera", choice: "lunch" }, { name: "Kabir", choice: "neither" },
    ]);
    expect(result.totals).toEqual([{ meal: "breakfast", count: 2 }, { meal: "lunch", count: 2 }]);
    expect(result.noReply).toEqual([]);
  });

  it("counts no reply as eating, and lists it apart", () => {
    const result = tally(evening, [{ name: "Asha", choice: "not" }, { name: "Ravi", choice: null }]);
    expect(result.totals).toEqual([{ meal: "dinner", count: 1 }]);
    expect(result.noReply).toEqual(["Ravi"]);
  });
});

describe("status text", () => {
  const visit = parseVisit("2026-01-31-2")!;

  it("shows totals first, then people", () => {
    expect(statusText(visit, undefined, [
      { name: "Asha", choice: "eating" }, { name: "Ravi", choice: "not" }, { name: "Meera", choice: null },
    ])).toBe([
      "🍽 <b>Dinner, Sat 31 Jan</b>", "", "<b>Dinner: 2</b>", "",
      "✅ Eating: Asha", "❌ Not eating: Ravi", "❔ No reply (counted as eating): Meera",
    ].join("\n"));
  });

  it("escapes names and tells apart people with the same name", () => {
    const text = statusText(visit, undefined, [{ name: "<b>", choice: "eating" }, { name: "<b>", choice: "eating" }]);
    expect(text).toContain("Eating: &lt;b&gt;, &lt;b&gt; (2)");
  });
});

it("button data survives a round trip within Telegram's 64 bytes", () => {
  const visitId = "2026-01-31-1";
  for (const action of [
    { type: "answer", visitId, choice: "breakfast" }, { type: "done", visitId },
    { type: "confirm", visitId, askedAt: 1769830000000 }, { type: "cancel", visitId }, { type: "refresh", visitId },
  ] as const) {
    const data = encodeAction(action);
    expect(data.length).toBeLessThanOrEqual(64);
    expect(decodeAction(data)).toEqual(action);
  }
  expect(decodeAction("nonsense")).toBeNull();
});
