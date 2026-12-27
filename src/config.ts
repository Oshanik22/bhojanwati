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

export interface VisitConfig {
  /** Sorts visits within a day, and is part of every visit id. */
  slot: string;
  name: string;
  meals: readonly Meal[];
  options: readonly Option[];
  /** When the private question goes out. "Cooking done" also appears then. */
  ask: string;
  reminders: readonly string[];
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
    ask: "00:00",
    reminders: ["08:00", "08:45"],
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
    ask: "17:00",
    reminders: ["19:00", "19:40"],
    close: "23:00",
  },
];

/** How long the "are you sure?" step of "Cooking done" stays valid. */
export const CONFIRM_MS = 2 * 60 * 1000;

/** Old visits and answers are deleted after this many days. */
export const KEEP_DAYS = 60;
