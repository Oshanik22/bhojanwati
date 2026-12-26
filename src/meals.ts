/** Pure meal counting: no Telegram, no storage. */
import type { Meal, Option, VisitConfig } from "./config";

export interface Reply {
  name: string;
  /** An option id, or null if they have not answered. */
  choice: string | null;
}

export interface Tally {
  totals: { meal: Meal; count: number }[];
  groups: { option: Option; names: string[] }[];
  noReply: string[];
}

export function findOption(config: VisitConfig, id: string | null): Option | undefined {
  return config.options.find((o) => o.id === id);
}

/** Someone who has not answered counts as eating every meal of the visit. */
export function tally(config: VisitConfig, replies: readonly Reply[]): Tally {
  const eats = (reply: Reply, meal: Meal) =>
    (findOption(config, reply.choice)?.meals ?? config.meals).includes(meal);
  return {
    totals: config.meals.map((meal) => ({
      meal,
      count: replies.filter((r) => eats(r, meal)).length,
    })),
    groups: config.options.map((option) => ({
      option,
      names: replies.filter((r) => r.choice === option.id).map((r) => r.name),
    })),
    noReply: replies.filter((r) => !findOption(config, r.choice)).map((r) => r.name),
  };
}
