import { Bot } from "grammy";
import { detectLang, targetsFor, type Lang } from "./lang";
import { translate } from "./translate";

// Ограничение нужно, чтобы ответ уместился в одно сообщение Telegram (4096 символов).
const MAX_INPUT_LENGTH = 1000;
const MAX_REPLY_LENGTH = 4096;

const FLAGS: Record<Lang, string> = { ru: "🇷🇺", en: "🇬🇧", kk: "🇰🇿" };

const HELP = [
  "Пришлите текст, и я его переведу:",
  "🇷🇺 русский → 🇬🇧 английский и 🇰🇿 казахский",
  "🇬🇧 английский → 🇷🇺 русский",
  "🇰🇿 казахский → 🇷🇺 русский",
].join("\n");

export function createBot(token: string, ai: Ai): Bot {
  const bot = new Bot(token);
  const chat = bot.chatType("private");

  chat.command(["start", "help"], (ctx) => ctx.reply(HELP));

  chat.on("message:text", async (ctx) => {
    const text = ctx.message.text;

    if (text.length > MAX_INPUT_LENGTH) {
      await ctx.reply(`Слишком длинный текст. Максимум ${MAX_INPUT_LENGTH} символов.`);
      return;
    }

    const source = detectLang(text);
    if (!source) {
      await ctx.reply("Не нашёл в сообщении текста для перевода.");
      return;
    }

    let reply: string;
    try {
      const parts = await Promise.all(
        targetsFor(source).map(
          async (target) => `${FLAGS[target]} ${await translate(ai, text, source, target)}`,
        ),
      );
      reply = parts.join("\n\n").slice(0, MAX_REPLY_LENGTH);
    } catch (error) {
      // В режиме webhook необработанная ошибка заставит Telegram присылать сообщение повторно.
      console.error("Ошибка перевода", error);
      reply = "Не получилось перевести. Попробуйте ещё раз чуть позже.";
    }

    await ctx.reply(reply);
  });

  chat.on("message", (ctx) => ctx.reply("Пока я умею переводить только текст."));

  return bot;
}
