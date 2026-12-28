/** Pure meal counting: no Telegram, no storage. */
import type { Meal, Option, VisitConfig } from "./config";

export interface Reply {
  name: string;
  /** An option id, or null if they have not answered. */
  choice: string | null;
  /** Extra people, who eat whatever this person eats. */
  guests: number;
  /** Away people don't eat and aren't asked, until they are back. */
  away: boolean;
}

export interface Tally {
  totals: { meal: Meal; count: number }[];
  groups: { option: Option; names: string[] }[];
  noReply: string[];
  away: string[];
}

export function findOption(config: VisitConfig, id: string | null): Option | undefined {
  return config.options.find((o) => o.id === id);
}

/** How many plates of one meal this person needs, guests included. */
export function plates(config: VisitConfig, reply: Reply, meal: Meal): number {
  if (reply.away) return 0;
  const meals = findOption(config, reply.choice)?.meals ?? config.meals;
  return meals.includes(meal) ? 1 + reply.guests : 0;
}

/**
 * Someone who has not answered counts as eating every meal of the visit,
 * unless they are away.
 */
export function tally(config: VisitConfig, replies: readonly Reply[]): Tally {
  const here = replies.filter((r) => !r.away);
  const label = (r: Reply) => (r.guests > 0 ? `${r.name} +${r.guests}` : r.name);
  return {
    totals: config.meals.map((meal) => ({
      meal,
      count: here.reduce((sum, r) => sum + plates(config, r, meal), 0),
    })),
    groups: config.options.map((option) => ({
      option,
      names: here.filter((r) => r.choice === option.id).map(label),
    })),
    noReply: here.filter((r) => !findOption(config, r.choice)).map(label),
    away: replies.filter((r) => r.away).map((r) => r.name),
  };
}
