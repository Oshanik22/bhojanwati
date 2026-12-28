# Bhojanwati

A Telegram bot that tells a shared home cook how many people are eating.

## The problem

Four people share a home cook who comes twice a day. Whoever is home has to say how many to cook for, which means chasing everyone in a chat and counting replies. Bhojanwati asks each person, reminds the ones who forget, and keeps one live count in the group.

```
Breakfast + lunch · Sat 31 Jan

Breakfast: 3
Lunch: 5

Both: Asha, Ravi
Lunch only: Meera +1
No reply (counted as eating): Kabir

[ Both ]         [ Breakfast only ]
[ Lunch only ]   [ Neither ]
[ Remove guest ] [ Add guest ]
[ Cooking done ] [ No cook ]
```

## Features

- **Private questions with buttons**, and reminders only for people who haven't answered.
- **One live status message per visit** in the group, edited as answers change.
- **Every changed answer is announced** in the group with the new total.
- **Guests** can be added to a meal. They eat what their host eats.
- **Away** people count as not eating and get no questions until they are back.
- **"No cook"** stops the reminders for a visit when the cook is on leave.
- **"Have you eaten?"** is asked after cooking, with one reminder. The group sees who has eaten, who hasn't, and whose share is free.
- **No reply counts as eating**, so nobody goes hungry, but it is clearly marked.
- **"Cooking done"** closes the visit after a confirmation and opens the next one for early answers. Visits also close by themselves.
- **Invite only.** People join with a private link, up to four. Everyone else is ignored.
- **Set up from a phone.** A `/setup` page connects the bot to Telegram, with no terminal.

| Visit | Cook comes | Ask | Remind until answered | Closes by itself |
| --- | --- | --- | --- | --- |
| Breakfast + lunch | 10:30 | 22:00 the night before | 09:30, 09:45, 10:00, 10:15 | 12:00 |
| Dinner | 20:30 | 17:00 | 19:30, 19:45, 20:00, 20:15 | 22:00 |

After a meal is cooked, only the people counted for it are asked if they have eaten: breakfast and dinner 30 minutes after cooking is done, lunch at 14:00. There is one reminder an hour later, and the buttons work for 12 hours after cooking.

Times are India time. They live in [`src/config.ts`](src/config.ts), with the meals and buttons.

| Command | Where | What it does |
| --- | --- | --- |
| `/status` | Private or group | Shows the count. In the group, it moves the live message to the bottom |
| `/linkgroup` | Group | Shows the live count in this group |
| `/away`, `/back` | Private | Stops and restarts being counted and asked |
| `/help` | Private | Explains the bot |
| `/leave` | Private | Leaves, and frees a place. Not in the menu, so it isn't tapped by accident |

## Architecture

```mermaid
flowchart LR
  T[Telegram] -- "webhook + secret header" --> W[Cloudflare Worker]
  P[Phone browser] -- "/setup" --> W
  C[Cron, every 5 min] --> W
  W --> D["Durable Object<br>bot + SQLite"]
  D -- "messages and edits" --> T
```

| File | Job |
| --- | --- |
| `src/config.ts` | Times, meals, buttons, limits |
| `src/schedule.ts` | Which visit is open and what is due. Pure functions |
| `src/meals.ts` | Counting. Pure functions |
| `src/messages.ts` | Message text and buttons |
| `src/bot.ts` | What each command, button and cron run does |
| `src/store.ts` | Every SQL query |
| `src/telegram.ts` | Small Telegram API client |
| `src/household.ts` | The Durable Object, which runs one job at a time |
| `src/setup.ts`, `src/secrets.ts` | The setup page and secret checks |

## Design decisions

- **One Durable Object with SQLite.** A household is tiny and needs strict ordering, so one object fits well. It handles one job at a time, so two answers arriving together can't leave an old count on screen.
- **Exactly one visit is open.** Closing one opens the next. Expiry is checked on every update as well as by cron, so a late cron run can't let an answer land on the wrong meal.
- **Reminders are sent at most once.** Each is recorded *before* it is sent. If Telegram doesn't respond, that reminder may be lost, but it is never repeated. The only retry is after "too many requests", when it was certainly not delivered.
- **After an outage, only the latest message is sent**, not a backlog.
- **Every button names its visit.** A button for a closed visit is refused, so it can't touch a newer meal.
- **"Cooking done" appears only on the day of the visit**, so tomorrow's breakfast can't be closed tonight. Confirmation expires after two minutes.
- **"No cook" is a mark, not a close**, so anyone can undo it if the cook turns up.
- **The eaters list is fixed when cooking ends**, so someone going away later doesn't rewrite who a meal was cooked for.
- **The group message heals itself.** Cron compares what it should show with what it last showed, and edits only if they differ.
- **Three secrets, not four.** The webhook secret is derived from the bot token with HMAC.
- **No bot framework.** The bot uses a handful of Telegram methods, so it has no runtime dependencies.

## Tests

You need Node 22.19 or newer.

```sh
npm ci
npm run typecheck
npm test
```

The tests run in Cloudflare's local Workers runtime with a real SQLite Durable Object. Only Telegram is mocked. They cover the schedule and time zone, duplicate reminders, changed answers, missing replies, guests, away members, cook leave, who has eaten, old buttons, non-members, the webhook check and the setup page. GitHub Actions runs the same commands on every pull request.

## Deploy your own

Follow [SETUP.md](SETUP.md). It takes a free Cloudflare account and works entirely from a phone.

## Privacy

The bot stores each member's Telegram ID and first name, the group ID, and recent answers. Answers are deleted after 60 days. Secrets stay in Cloudflare, and are never committed or logged.
