import { Bot, InlineKeyboard, InputFile, type Context } from "grammy";
import { handleBarText, type BarDeps } from "./bar/chat";
import { PHONE } from "./bar/prompt.js";
import type { BarSettings } from "./bar/submit";
import { generateImage } from "./image";
import { isDrawRequest } from "./intent";
import { restoreKazakh } from "./kazakh";
import { MODE_BUTTONS, modeKeyboard } from "./keyboard";
import { detectLang, type Lang } from "./lang";
import { handleShopText, openShop, SHOP_GREETING, type ShopDeps } from "./shop/chat";
import { SHOP_WORDS } from "./shop/match";
import { transcribe } from "./speech";
import { loadChat, updateChat, type Chat } from "./store";
import { translate } from "./translate";

// Ограничение нужно, чтобы ответ уместился в одно сообщение Telegram (4096 символов).
const MAX_INPUT_LENGTH = 1000;
const MAX_REPLY_LENGTH = 4096;
// Минута речи — это около 47 нейронов и обычно не больше 1000 символов.
const MAX_VOICE_SECONDS = 60;

const FLAGS: Record<Lang, string> = { ru: "🇷🇺", en: "🇬🇧", kk: "🇰🇿" };

const HELP = [
  "У меня три режима, они переключаются кнопками внизу.",
  "🌐 Переводчик: пришлите текст на русском, английском или казахском и выберите кнопкой язык. " +
    "Если написать казахские слова русскими буквами, я исправлю буквы ә ғ қ ң ө ұ ү һ і. " +
    "Чтобы получить картинку, начните с «нарисуй» или нажмите «🎨 Картинка».",
  "🍺 Бар: вопросы о меню, ценах, графике и адресе The Old Bricks Bar. Забронировать стол — /book, " +
    "начать диалог заново — /reset.",
  "🛒 Магазин: цены и ответы о барных аксессуарах из нашего интернет-магазина — /shop.",
  "Голосовые сообщения (до минуты) понимаю во всех режимах.",
].join("\n\n");

const BAR_GREETING =
  "Это The Old Bricks Bar. Спрашивай про меню, цены, график работы и как нас найти. Чтобы забронировать стол, нажми /book.";
const TRANSLATOR_GREETING = "Режим переводчика. Пришлите текст или голосовое сообщение.";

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

/** Состояние чата; если база недоступна, бот работает как переводчик. */
async function chatState(db: D1Database, chatId: number): Promise<Chat | null> {
  try {
    return await loadChat(db, chatId);
  } catch (error) {
    console.error("Не удалось прочитать состояние чата", error);
    return null;
  }
}

/** Сохраняет изменения и отвечает на команду; об ошибке базы сообщает, а не падает. */
async function saveAndReply(
  ctx: Context,
  db: D1Database,
  patch: Partial<Chat>,
  text: string,
): Promise<void> {
  try {
    await updateChat(db, ctx.chat!.id, patch);
  } catch (error) {
    console.error("Не удалось сохранить состояние чата", error);
    await ctx.reply("Что-то пошло не так. Попробуйте ещё раз чуть позже.");
    return;
  }
  await ctx.reply(text, { reply_markup: modeKeyboard });
}

export function createBot(
  token: string,
  ai: Ai,
  db: D1Database,
  settings: BarSettings = { adminChatIds: [] },
  shop?: Fetcher,
): Bot {
  const bot = new Bot(token);
  const chat = bot.chatType("private");
  const bar: BarDeps = { ai, db, settings };
  const store: ShopDeps | null = shop ? { ai, db, shop } : null;

  /** Отвечает, если чат в режиме бара или магазина. false — это переводчик. */
  async function converse(ctx: Context, state: Chat | null, text: string): Promise<boolean> {
    if (state?.mode === "shop" && store) {
      await handleShopText(ctx, store, state, text);
      return true;
    }
    if (state?.mode !== "bar") return false;

    // Вопрос об аксессуаре в режиме бара: в меню их нет, отвечает магазин.
    if (store && !state.booking && SHOP_WORDS.test(text)) await handleShopText(ctx, store, state, text);
    else await handleBarText(ctx, bar, state, text);
    return true;
  }

  /** Переключает режим; разговор с баром и с магазином не смешиваются. */
  async function switchTo(ctx: Context, mode: "bar" | "shop", greeting: string): Promise<void> {
    const state = await chatState(db, ctx.chat!.id);
    const patch: Partial<Chat> = state?.mode === mode ? { mode } : { mode, history: [] };
    if (mode === "shop") patch.booking = null;
    await saveAndReply(ctx, db, patch, greeting);
  }

  // Работает и в группах: так узнают ID чата администратора для заявок.
  bot.command("id", (ctx) => ctx.reply(`ID этого чата: ${ctx.chat.id}`));

  chat.command("help", (ctx) => saveAndReply(ctx, db, { booking: null }, HELP));
  chat.command("start", async (ctx) => {
    // Сайт открывает бота ссылкой ?start=shop или ?start=<id товара>.
    if (store && ctx.match) await openShop(ctx, store, ctx.match);
    else await saveAndReply(ctx, db, { booking: null }, HELP);
  });
  chat.command("reset", (ctx) =>
    saveAndReply(ctx, db, { history: [], booking: null }, "Контекст очищен."),
  );
  chat.command("bar", (ctx) => switchTo(ctx, "bar", BAR_GREETING));
  chat.hears(MODE_BUTTONS.bar, (ctx) => switchTo(ctx, "bar", BAR_GREETING));
  chat.command("shop", (ctx) => switchTo(ctx, "shop", SHOP_GREETING));
  chat.hears(MODE_BUTTONS.shop, (ctx) => switchTo(ctx, "shop", SHOP_GREETING));

  const toTranslator = (ctx: Context) =>
    saveAndReply(ctx, db, { mode: "translate", booking: null }, TRANSLATOR_GREETING);
  chat.command("translate", toTranslator);
  chat.hears(MODE_BUTTONS.translate, toTranslator);

  chat.command("book", async (ctx) => {
    const state = await chatState(db, ctx.chat.id);
    try {
      await updateChat(db, ctx.chat.id, { mode: "bar" });
    } catch (error) {
      console.error("Не удалось начать бронь", error);
      await ctx.reply(`Сейчас не получается оформить заявку. Позвоните нам: ${PHONE}.`);
      return;
    }
    if (state) await handleBarText(ctx, bar, state, "/book");
  });

  chat.on("message:text", async (ctx) => {
    const text = ctx.message.text;

    if (text.length > MAX_INPUT_LENGTH) {
      await ctx.reply(`Слишком длинный текст. Максимум ${MAX_INPUT_LENGTH} символов.`);
      return;
    }

    // Проверка режима идёт первой: для брони нужны и ответы из одних цифр.
    const state = await chatState(db, ctx.chat.id);
    if (await converse(ctx, state, text)) return;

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
    const state = await chatState(db, ctx.chat.id);
    if (await converse(ctx, state, text)) return;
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

  chat.on("message", (ctx) => ctx.reply("Я понимаю только текст и голосовые сообщения."));

  return bot;
}
