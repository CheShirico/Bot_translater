import { Bot, InlineKeyboard, InputFile, type Context } from "grammy";
import { handleBarText, type BarDeps } from "./bar/chat";
import { PHONE } from "./bar/prompt.js";
import type { BarSettings } from "./bar/submit";
import { MODE_BUTTONS, modeKeyboard } from "./keyboard";
import { handleShopText, openShop, SHOP_GREETING, type ShopDeps } from "./shop/chat";
import { ORDER_WORDS, SHOP_WORDS } from "./shop/match";
import { transcribe } from "./speech";
import { loadChat, updateChat, type Chat } from "./store";

// Ограничение нужно, чтобы ответ уместился в одно сообщение Telegram (4096 символов).
const MAX_INPUT_LENGTH = 1000;
const MAX_REPLY_LENGTH = 4096;
// Минута речи — это около 47 нейронов и обычно не больше 1000 символов.
const MAX_VOICE_SECONDS = 60;

const HELP = [
  "У меня два режима, они переключаются кнопками внизу.",
  "🍺 Бар: вопросы о меню, ценах, графике и адресе The Old Bricks Bar. Забронировать стол — /book, " +
    "начать диалог заново — /reset.",
  "🛒 Магазин: цены и ответы о барных аксессуарах из нашего интернет-магазина — /shop.",
  "Голосовые сообщения (до минуты) понимаю в обоих режимах.",
].join("\n\n");

const BAR_GREETING =
  "Это The Old Bricks Bar. Спрашивай про меню, цены, график работы и как нас найти. Чтобы забронировать стол, нажми /book.";
// Помечает расшифровку голосового сообщения.
const TRANSCRIBED = "🎤 ";

async function download(token: string, path: string): Promise<Uint8Array> {
  // В адресе есть токен бота, поэтому сам адрес не попадает ни в ошибки, ни в логи.
  const response = await fetch(`https://api.telegram.org/file/bot${token}/${path}`);
  if (!response.ok) throw new Error(`Telegram не отдал файл: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

/** Состояние чата или null, если база недоступна. */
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

  /** Отвечает в режиме чата: магазин или бар. */
  async function converse(ctx: Context, text: string): Promise<void> {
    const state = await chatState(db, ctx.chat!.id);
    if (!state) {
      await ctx.reply(`Что-то пошло не так. Попробуйте ещё раз чуть позже или позвоните нам: ${PHONE}.`);
      return;
    }
    // Вопрос об аксессуаре или о статусе заказа в режиме бара: в меню их нет, отвечает магазин.
    // Если консультант только что просил номер заказа, сообщение с цифрами — ответ ему.
    const last = state.history.at(-1);
    const answersOrderQuestion = last?.role === "assistant" && ORDER_WORDS.test(last.content) && /\d/.test(text);
    const asksShop = state.mode === "shop" || (!state.booking && (SHOP_WORDS.test(text) || ORDER_WORDS.test(text) || answersOrderQuestion));
    if (store && asksShop) await handleShopText(ctx, store, state, text);
    else await handleBarText(ctx, bar, state, text);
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

    await converse(ctx, text);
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

    // Покупатель или гость видит, что именно расслышал бот.
    await ctx.reply(`${TRANSCRIBED}${text}`.slice(0, MAX_REPLY_LENGTH), {
      reply_parameters: { message_id: ctx.message.message_id },
    });
    await converse(ctx, text);
  });

  chat.on("message", (ctx) => ctx.reply("Я понимаю только текст и голосовые сообщения."));

  return bot;
}
