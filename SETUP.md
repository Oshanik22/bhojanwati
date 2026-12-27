# Setup

Everything here works in a phone browser. Menu names were checked against Cloudflare's documentation in December 2026.

> **Keep these private:** the three secrets, the join link and your Worker's address. Hide them in screenshots.

## 1. Create the bot

In Telegram, open **@BotFather**, send `/newbot` and follow the steps. Save the token in a password manager.

## 2. Connect Cloudflare

1. Fork this repository, or use your own copy.
2. Create a free account at [dash.cloudflare.com](https://dash.cloudflare.com).
3. Open **Workers & Pages** and select **Create application**.
4. Choose **GitHub**, sign in, and allow access to only this repository.
5. Select the repository and check these settings:

   | Setting | Value |
   | --- | --- |
   | Name | `bhojanwati` (must match `wrangler.jsonc`) |
   | Build command | leave empty |
   | Deploy command | `npx wrangler deploy` |

6. Deploy. This also creates the storage and the 5-minute timer.
7. In the Worker, open **Settings** > **Build** > **Branch control** and turn off **Enable Preview Builds**. Only `main` should deploy.

From now on, every change merged to `main` deploys by itself.

## 3. Add the secrets

In the Worker, open **Settings** > **Variables and Secrets** > **Add**. Choose the type **Secret** for each one, then deploy.

| Name | Value |
| --- | --- |
| `BOT_TOKEN` | The token from BotFather |
| `JOIN_CODE` | 8 to 64 letters and numbers, nothing else. Make it random, such as 20 characters |
| `ADMIN_KEY` | At least 16 characters. A password manager can make one |

Use **Variables and Secrets**, not **Build variables and secrets**. The bot can't read the second kind.

## 4. Connect Telegram

1. Open your Worker's address, ending in `workers.dev`, and add `/setup`.
2. Enter your `ADMIN_KEY`.
3. Every line should show ✅. The page then has your private join link, hidden until you tap it.

Run this again if you change `BOT_TOKEN` or the Worker's address.

## 5. Try it alone

1. Open the join link and press **Start**.
2. Tap an answer, then a different one.
3. Send `/status`.
4. Press **Cooking done** and confirm. The button is there only from 00:00 to 12:00 and from 17:00 to 22:00, India time.

## 6. Invite the others

Send each person the join link privately. Everyone must open it and press **Start**, because Telegram doesn't let a bot message someone first.

## 7. Link the group

1. Create a Telegram group with everyone in it and add the bot.
2. Send `/linkgroup` in the group. Pick it from the `/` menu if you can.
3. The live count appears. You can pin it, but a new one is posted for each visit.

## If something goes wrong

| Problem | Try this |
| --- | --- |
| The build fails | Check that the Worker is named `bhojanwati`, then read the last lines of the build log |
| `/setup` says a secret is missing | Check its name in **Variables and Secrets**, and that you deployed after adding it |
| "Unauthorized" on `/setup` | `BOT_TOKEN` is wrong. Copy it from BotFather again |
| The bot ignores the join link | The code doesn't match `JOIN_CODE`, or four people have already joined |
| The bot ignores `/linkgroup` | Join privately first. Then try `/linkgroup@your_bot_username`. Group admins must turn off "Remain anonymous" |
| No reminders | A new timer can take up to 15 minutes to start. Check that the person hasn't blocked the bot |
| Someone moved out | They send `/leave` to the bot. To stop them rejoining, change `JOIN_CODE` |
