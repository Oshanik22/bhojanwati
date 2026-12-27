import { describe, expect, it } from "vitest";
import { VISITS } from "../src/config";
import { dueStep, isExpired, localTime, parseVisit, visitAfter, visitAt, visitToOpen } from "../src/schedule";

const morning = parseVisit("2026-01-31-1")!;
const evening = parseVisit("2026-01-31-2")!;

describe("time zone", () => {
  it("uses India time, where the day starts at 18:30 UTC", () => {
    expect(localTime(Date.parse("2026-01-30T18:29:59Z"))).toBe("2026-01-30T23:59");
    expect(localTime(Date.parse("2026-01-30T18:30:00Z"))).toBe("2026-01-31T00:00");
  });

  it("matches the agreed meal times", () => {
    expect(VISITS.map((v) => [v.ask, v.reminders, v.close])).toEqual([
      ["00:00", ["08:00", "08:45"], "12:00"],
      ["17:00", ["19:00", "19:40"], "23:00"],
    ]);
  });
});

describe("which visit is open", () => {
  it.each([
    ["2026-01-31T00:00", "2026-01-31-1"],
    ["2026-01-31T11:59", "2026-01-31-1"],
    ["2026-01-31T12:00", "2026-01-31-2"],
    ["2026-01-31T22:59", "2026-01-31-2"],
    ["2026-01-31T23:00", "2026-02-01-1"],
    ["2026-12-31T23:30", "2027-01-01-1"],
    ["2028-02-28T23:30", "2028-02-29-1"],
  ])("at %s it is %s", (now, id) => expect(visitAt(now).id).toBe(id));

  it("goes morning, evening, next morning", () => {
    expect(visitAfter(morning).id).toBe("2026-01-31-2");
    expect(visitAfter(evening).id).toBe("2026-02-01-1");
  });

  it("closes at the closing time, not before", () => {
    expect(isExpired(morning, "2026-01-31T11:59")).toBe(false);
    expect(isExpired(morning, "2026-01-31T12:00")).toBe(true);
  });

  it("opens the next visit early, but skips visits missed in an outage", () => {
    expect(visitToOpen(evening, "2026-01-31T20:30").id).toBe("2026-02-01-1");
    expect(visitToOpen(morning, "2026-02-03T18:00").id).toBe("2026-02-03-2");
  });

  it("rejects ids that are not visits", () => {
    for (const id of ["", "2026-01-31", "2026-01-31-9", "x-1"]) expect(parseVisit(id)).toBeNull();
  });
});

describe("what is due", () => {
  it.each([
    ["2026-01-30T23:59", null], ["2026-01-31T00:00", 0], ["2026-01-31T07:59", 0],
    ["2026-01-31T08:00", 1], ["2026-01-31T08:44", 1], ["2026-01-31T08:45", 2],
  ])("morning at %s: %s", (now, step) => expect(dueStep(morning, now)).toBe(step));

  it.each([
    ["2026-01-31T16:59", null], ["2026-01-31T17:00", 0], ["2026-01-31T19:00", 1], ["2026-01-31T19:40", 2],
  ])("evening at %s: %s", (now, step) => expect(dueStep(evening, now)).toBe(step));
});
