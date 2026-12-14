import { webhookCallback, type Bot } from "grammy";
import { createBot } from "./bot";

// Секреты задаются через `wrangler secret`, остальные поля Env генерирует `wrangler types`.
type WorkerEnv = Env & {
  BOT_TOKEN: string;
  WEBHOOK_SECRET: string;
  // Необязательные: куда отправлять заявки на бронь.
  ADMIN_CHAT_IDS?: string;
  SHEET_WEBHOOK_URL?: string;
  SHEET_SECRET?: string;
};

// Один экземпляр на изолят, чтобы не запрашивать данные о боте на каждое сообщение.
let bot: Bot | undefined;

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    if (request.method !== "POST") return new Response("OK");

    // Без секрета любой смог бы присылать боту поддельные обновления.
    if (!env.BOT_TOKEN || !env.WEBHOOK_SECRET) {
      console.error("Не заданы секреты BOT_TOKEN и WEBHOOK_SECRET");
      return new Response("Not configured", { status: 500 });
    }

    bot ??= createBot(env.BOT_TOKEN, env.AI, env.DB, {
      adminChatIds: (env.ADMIN_CHAT_IDS ?? "").split(",").map((id) => id.trim()).filter(Boolean),
      sheetUrl: env.SHEET_WEBHOOK_URL,
      sheetSecret: env.SHEET_SECRET,
    }, env.SHOP);
    const handle = webhookCallback(bot, "cloudflare-mod", {
      secretToken: env.WEBHOOK_SECRET,
      // Модель отвечает дольше 10 секунд по умолчанию; Telegram ждёт ответа до минуты.
      timeoutMilliseconds: 50_000,
    });
    return handle(request);
  },
};
