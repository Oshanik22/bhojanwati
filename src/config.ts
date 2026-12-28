/** Everything you might want to adjust. Times are 24-hour, in TIME_ZONE. */

export const TIME_ZONE = "Asia/Kolkata";
export const MAX_MEMBERS = 4;

export type Meal = "breakfast" | "lunch" | "dinner";

export interface Option {
  /** Stored in the database and in button data, so keep it short and stable. */
  id: string;
  label: string;
  meals: readonly Meal[];
}

/** A private message asking for an answer. The first is the question, the rest are reminders. */
export interface Prompt {
  time: string;
  /** Sent the evening before the visit. */
  dayBefore?: boolean;
}

/** Every 15 minutes in the hour before the cook comes. */
function beforeCook(arrives: string): Prompt[] {
  const [hour, minute] = arrives.split(":").map(Number) as [number, number];
  return [60, 45, 30, 15].map((before) => {
    const at = hour * 60 + minute - before;
    return { time: `${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}` };
  });
}

export interface VisitConfig {
  /** Sorts visits within a day, and is part of every visit id. */
  slot: string;
  name: string;
  meals: readonly Meal[];
  options: readonly Option[];
  /** In time order. Only people who haven't answered get them. */
  prompts: readonly Prompt[];
  /** "Cooking done" appears from this time, so a visit can't be closed the night before. */
  doneFrom: string;
  /** When the visit closes if nobody presses "Cooking done". */
  close: string;
}

/** In the order they happen in a day. */
export const VISITS: readonly VisitConfig[] = [
  {
    slot: "1",
    name: "Breakfast + lunch",
    meals: ["breakfast", "lunch"],
    options: [
      { id: "both", label: "Both", meals: ["breakfast", "lunch"] },
      { id: "breakfast", label: "Breakfast only", meals: ["breakfast"] },
      { id: "lunch", label: "Lunch only", meals: ["lunch"] },
      { id: "neither", label: "Neither", meals: [] },
    ],
    prompts: [{ time: "22:00", dayBefore: true }, ...beforeCook("10:30")],
    doneFrom: "00:00",
    close: "12:00",
  },
  {
    slot: "2",
    name: "Dinner",
    meals: ["dinner"],
    options: [
      { id: "eating", label: "Eating", meals: ["dinner"] },
      { id: "not", label: "Not eating", meals: [] },
    ],
    prompts: [{ time: "17:00" }, ...beforeCook("20:30")],
    doneFrom: "17:00",
    close: "22:00",
  },
];

/** When to ask "Have you eaten?": a while after the visit closes, or at a fixed time. */
export const EATEN_ASK: Record<Meal, { minutesAfterCooking: number } | { at: string }> = {
  breakfast: { minutesAfterCooking: 30 },
  lunch: { at: "14:00" },
  dinner: { minutesAfterCooking: 30 },
};

/** The one reminder goes out this long after the question. */
export const EATEN_REMIND_MINUTES = 60;

/** "Eaten" buttons work for this long after the visit closes. */
export const EATEN_OPEN_HOURS = 12;

/** Most guests one person can add to a visit. */
export const MAX_GUESTS = 10;

/** How long the "are you sure?" step of "Cooking done" stays valid. */
export const CONFIRM_MS = 2 * 60 * 1000;

/** Old visits and answers are deleted after this many days. */
export const KEEP_DAYS = 60;
