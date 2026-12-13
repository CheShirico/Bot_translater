import { Bot, InlineKeyboard } from "grammy";
import { restoreKazakh } from "./kazakh";
import { detectLang, type Lang } from "./lang";
import { translate } from "./translate";

// Ограничение нужно, чтобы ответ уместился в одно сообщение Telegram (4096 символов).
const MAX_INPUT_LENGTH = 1000;
const MAX_REPLY_LENGTH = 4096;

const FLAGS: Record<Lang, string> = { ru: "🇷🇺", en: "🇬🇧", kk: "🇰🇿" };

const HELP = [
  "Пришлите текст на русском, английском или казахском и выберите кнопкой язык перевода.",
  "Если написать казахские слова русскими буквами, я исправлю буквы ә ғ қ ң ө ұ ү һ і.",
].join("\n\n");

const CHOOSE = "Выберите язык перевода:";
// Помечает сообщение с исправленным текстом: при нажатии кнопки переводится он.
const CORRECTED = "✏️ ";

// Кнопки остаются под ответом, чтобы тот же текст можно было перевести на другой язык.
const targetButtons = new InlineKeyboard()
  .text("🇬🇧 Английский", "to:en")
  .text("🇰🇿 Казахский", "to:kk")
  .row()
  .text("🇷🇺 Русский", "to:ru");

async function translated(ai: Ai, text: string, target: Lang): Promise<string> {
  try {
    const result = await translate(ai, text, target);
    return `${FLAGS[target]} ${result}`.slice(0, MAX_REPLY_LENGTH);
  } catch (error) {
    // В режиме webhook необработанная ошибка заставит Telegram присылать сообщение повторно.
    console.error("Ошибка перевода", error);
    return "Не получилось перевести. Попробуйте ещё раз чуть позже.";
  }
}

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

    // Латиницу не проверяем: восстанавливать казахские буквы можно только в кириллице.
    const corrected = source === "en" ? null : await restoreKazakh(ai, text);

    // Ответ на сообщение позволяет при нажатии кнопки взять текст без хранилища.
    let textMessageId = ctx.message.message_id;
    if (corrected) {
      const sent = await ctx.reply(`${CORRECTED}${corrected}`, {
        reply_parameters: { message_id: textMessageId },
      });
      textMessageId = sent.message_id;
    }

    await ctx.reply(CHOOSE, {
      reply_parameters: { message_id: textMessageId },
      reply_markup: targetButtons,
    });
  });

  chat.callbackQuery(/^to:(ru|en|kk)$/, async (ctx) => {
    const target = ctx.match[1] as Lang;
    const message = ctx.callbackQuery.message;
    const replied = message?.reply_to_message?.text;

    if (!replied) {
      await ctx.answerCallbackQuery("Пришлите текст ещё раз.");
      return;
    }

    const text = replied.startsWith(CORRECTED) ? replied.slice(CORRECTED.length) : replied;

    try {
      await ctx.answerCallbackQuery();
      const reply = await translated(ai, text, target);
      // Повторное нажатие той же кнопки: Telegram не разрешает заменить текст на такой же.
      if (reply !== message.text) {
        await ctx.editMessageText(reply, { reply_markup: targetButtons });
      }
    } catch (error) {
      console.error("Не удалось показать перевод", error);
    }
  });

  chat.on("message", (ctx) => ctx.reply("Пока я умею переводить только текст."));

  return bot;
}
