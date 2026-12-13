import { Bot, InlineKeyboard, InputFile, type Context } from "grammy";
import { generateImage } from "./image";
import { isDrawRequest } from "./intent";
import { restoreKazakh } from "./kazakh";
import { detectLang, type Lang } from "./lang";
import { transcribe } from "./speech";
import { translate } from "./translate";

// Ограничение нужно, чтобы ответ уместился в одно сообщение Telegram (4096 символов).
const MAX_INPUT_LENGTH = 1000;
const MAX_REPLY_LENGTH = 4096;
// Минута речи — это около 47 нейронов и обычно не больше 1000 символов.
const MAX_VOICE_SECONDS = 60;

const FLAGS: Record<Lang, string> = { ru: "🇷🇺", en: "🇬🇧", kk: "🇰🇿" };

const HELP = [
  "Пришлите текст на русском, английском или казахском и выберите кнопкой язык перевода.",
  "Голосовые сообщения (до минуты) я сначала запишу текстом.",
  "Чтобы получить картинку, начните с «нарисуй» или нажмите «🎨 Картинка».",
  "Если написать казахские слова русскими буквами, я исправлю буквы ә ғ қ ң ө ұ ү һ і.",
].join("\n\n");

const CHOOSE = "Перевести или нарисовать?";
// Помечает сообщение с исправленным текстом: при нажатии кнопки переводится он.
const CORRECTED = "✏️ ";
// Помечает расшифровку голосового сообщения.
const TRANSCRIBED = "🎤 ";

// Кнопки остаются под ответом, чтобы тот же текст можно было перевести на другой язык.
const targetButtons = new InlineKeyboard()
  .text("🇬🇧 Английский", "to:en")
  .text("🇰🇿 Казахский", "to:kk")
  .row()
  .text("🇷🇺 Русский", "to:ru")
  .text("🎨 Картинка", "image");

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

/** Текст, к которому относятся кнопки: сообщение, на которое ответил бот. */
function sourceText(replied: string | undefined): string | undefined {
  const prefix = [CORRECTED, TRANSCRIBED].find((mark) => replied?.startsWith(mark));
  return prefix ? replied?.slice(prefix.length) : replied;
}

async function download(token: string, path: string): Promise<Uint8Array> {
  // В адресе есть токен бота, поэтому сам адрес не попадает ни в ошибки, ни в логи.
  const response = await fetch(`https://api.telegram.org/file/bot${token}/${path}`);
  if (!response.ok) throw new Error(`Telegram не отдал файл: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

async function draw(ctx: Context, ai: Ai, request: string, replyTo: number): Promise<void> {
  try {
    await ctx.replyWithChatAction("upload_photo");
    const image = await generateImage(ai, request);
    await ctx.replyWithPhoto(new InputFile(image, "image.jpg"), {
      reply_parameters: { message_id: replyTo },
    });
  } catch (error) {
    console.error("Ошибка генерации картинки", error);
    await ctx
      .reply("Не получилось нарисовать. Попробуйте другой текст или чуть позже.")
      .catch((replyError) => console.error("Не удалось сообщить об ошибке", replyError));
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

    if (isDrawRequest(text)) {
      await draw(ctx, ai, text, ctx.message.message_id);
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

  chat.on("message:voice", async (ctx) => {
    if (ctx.message.voice.duration > MAX_VOICE_SECONDS) {
      await ctx.reply(`Слишком длинная запись. Максимум ${MAX_VOICE_SECONDS} секунд.`);
      return;
    }

    let text: string;
    try {
      await ctx.replyWithChatAction("typing");
      const file = await ctx.getFile();
      if (!file.file_path) throw new Error("Telegram не вернул путь к файлу");
      text = await transcribe(ai, await download(token, file.file_path));
    } catch (error) {
      console.error("Ошибка распознавания", error);
      await ctx.reply("Не получилось распознать запись. Попробуйте ещё раз чуть позже.");
      return;
    }

    if (!text) {
      await ctx.reply("Не разобрал речь в этой записи.");
      return;
    }

    // Как и с исправленным текстом: кнопки отвечают на расшифровку и берут текст из неё.
    const sent = await ctx.reply(`${TRANSCRIBED}${text}`.slice(0, MAX_REPLY_LENGTH), {
      reply_parameters: { message_id: ctx.message.message_id },
    });
    if (isDrawRequest(text)) {
      await draw(ctx, ai, text, sent.message_id);
      return;
    }
    await ctx.reply(CHOOSE, {
      reply_parameters: { message_id: sent.message_id },
      reply_markup: targetButtons,
    });
  });

  chat.callbackQuery(/^to:(ru|en|kk)$/, async (ctx) => {
    const target = ctx.match[1] as Lang;
    const message = ctx.callbackQuery.message;
    const text = sourceText(message?.reply_to_message?.text);

    if (!text) {
      await ctx.answerCallbackQuery("Пришлите текст ещё раз.");
      return;
    }

    try {
      await ctx.answerCallbackQuery();
      const reply = await translated(ai, text, target);
      // Повторное нажатие той же кнопки: Telegram не разрешает заменить текст на такой же.
      if (reply !== message?.text) {
        await ctx.editMessageText(reply, { reply_markup: targetButtons });
      }
    } catch (error) {
      console.error("Не удалось показать перевод", error);
    }
  });

  chat.callbackQuery("image", async (ctx) => {
    const original = ctx.callbackQuery.message?.reply_to_message;
    const text = sourceText(original?.text);

    if (!original || !text) {
      await ctx.answerCallbackQuery("Пришлите текст ещё раз.");
      return;
    }

    await ctx.answerCallbackQuery("Рисую…");
    await draw(ctx, ai, text, original.message_id);
  });

  chat.on("message", (ctx) => ctx.reply("Пока я умею переводить только текст и голосовые сообщения."));

  return bot;
}
