/** Everything you might want to adjust. Times are 24-hour, in TIME_ZONE. */

export const TIME_ZONE = "Asia/Kolkata";
export const MAX_MEMBERS = 4;

export type Meal = "breakfast" | "lunch" | "dinner";

export interface Option {
  /** Stored in the database and in button data, so keep it short and stable. */
  id: string;
  label: string;
  icon: string;
  meals: readonly Meal[];
}

/** A private message asking for an answer. The first is the question, the rest are reminders. */
export interface Prompt {
  time: string;
  /** Sent the evening before the visit. */
  dayBefore?: boolean;
  /** Arrives without a sound. */
  silent?: boolean;
}

/** One prompt an hour, on the hour, from `first` to `last`. */
const hourly = (first: number, last: number, extra: Omit<Prompt, "time"> = {}): Prompt[] =>
  Array.from({ length: last - first + 1 }, (_, i) => ({
    time: `${String(first + i).padStart(2, "0")}:00`, ...extra,
  }));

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
      { id: "both", label: "Both", icon: "✅", meals: ["breakfast", "lunch"] },
      { id: "breakfast", label: "Breakfast only", icon: "🍳", meals: ["breakfast"] },
      { id: "lunch", label: "Lunch only", icon: "🍱", meals: ["lunch"] },
      { id: "neither", label: "Neither", icon: "❌", meals: [] },
    ],
    prompts: [
      ...hourly(22, 23, { dayBefore: true }),
      ...hourly(0, 0),
      ...hourly(1, 6, { silent: true }),
      ...hourly(7, 11),
    ],
    doneFrom: "00:00",
    close: "12:00",
  },
  {
    slot: "2",
    name: "Dinner",
    meals: ["dinner"],
    options: [
      { id: "eating", label: "Eating", icon: "✅", meals: ["dinner"] },
      { id: "not", label: "Not eating", icon: "❌", meals: [] },
    ],
    prompts: hourly(17, 21),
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
