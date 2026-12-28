import { describe, expect, it } from "vitest";
import { VISITS } from "../src/config";
import { canBeDone, dueStep, eatenStep, isExpired, localTime, parseVisit, visitAfter, visitAt, visitToOpen } from "../src/schedule";

const morning = parseVisit("2026-01-31-1")!;
const evening = parseVisit("2026-01-31-2")!;

describe("time zone", () => {
  it("uses India time, where the day starts at 18:30 UTC", () => {
    expect(localTime(Date.parse("2026-01-30T18:29:59Z"))).toBe("2026-01-30T23:59");
    expect(localTime(Date.parse("2026-01-30T18:30:00Z"))).toBe("2026-01-31T00:00");
  });

  it("matches the agreed meal times", () => {
    const prompts = VISITS.map((v) => v.prompts.map((p) =>
      `${p.dayBefore ? "-" : ""}${p.time.slice(0, 2)}${p.silent ? " silent" : ""}`));
    expect(prompts).toEqual([
      ["-22", "-23", "00", "01 silent", "02 silent", "03 silent", "04 silent", "05 silent", "06 silent",
        "07", "08", "09", "10", "11"],
      ["17", "18", "19", "20", "21"],
    ]);
    expect(VISITS.map((v) => v.close)).toEqual(["12:00", "22:00"]);
  });
});

describe("which visit is open", () => {
  it.each([
    ["2026-01-31T00:00", "2026-01-31-1"],
    ["2026-01-31T11:59", "2026-01-31-1"],
    ["2026-01-31T12:00", "2026-01-31-2"],
    ["2026-01-31T21:59", "2026-01-31-2"],
    ["2026-01-31T22:00", "2026-02-01-1"],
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

describe("have you eaten", () => {
  const ist = (time: string) => Date.parse(`2026-01-31T${time}:00+05:30`);
  it.each([
    ["breakfast", "09:59", null], ["breakfast", "10:00", 0], ["breakfast", "10:59", 0], ["breakfast", "11:00", 1],
    ["lunch", "13:59", null], ["lunch", "14:00", 0], ["lunch", "15:00", 1],
  ] as const)("%s at %s, when cooking ended at 09:30: %s", (meal, now, step) =>
    expect(eatenStep(morning, meal, ist("09:30"), ist(now))).toBe(step));
});

describe("what is due", () => {
  it.each([
    ["2026-01-30T21:59", null], ["2026-01-30T22:00", 0], ["2026-01-30T22:59", 0], ["2026-01-30T23:00", 1],
    ["2026-01-31T00:00", 2], ["2026-01-31T07:00", 9], ["2026-01-31T11:59", 13],
  ])("morning at %s: %s", (now, step) => expect(dueStep(morning, now)).toBe(step));

  it.each([
    ["2026-01-31T16:59", null], ["2026-01-31T17:00", 0], ["2026-01-31T18:00", 1], ["2026-01-31T21:00", 4],
  ])("evening at %s: %s", (now, step) => expect(dueStep(evening, now)).toBe(step));

  it("lets a visit be marked done only on its own day", () => {
    expect(canBeDone(morning, "2026-01-30T23:59")).toBe(false);
    expect(canBeDone(morning, "2026-01-31T00:00")).toBe(true);
    expect(canBeDone(evening, "2026-01-31T16:59")).toBe(false);
    expect(canBeDone(evening, "2026-01-31T17:00")).toBe(true);
  });
});
