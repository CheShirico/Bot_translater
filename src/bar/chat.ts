// Режим «Бар»: ответы гостям и заявки на бронь. Перенесено из бота The Old Bricks Bar.
import { Keyboard, type Context } from "grammy";
import { takeBooking, updateChat, type Chat, type Message } from "../store";
import { MODEL } from "../translate";
import { BOOKING_INTENT_RE } from "./booking.js";
import { intakeTurn, startIntake } from "./bookingIntake.js";
import { getPriceIndex, respondWithGuard } from "./guard.js";
import knowledge from "./knowledge.md";
import { buildSystemPrompt, leaksInstructions, PHONE } from "./prompt.js";
import { almatyNow } from "./schedule.js";
import { submitBooking, type BarSettings, type Booking } from "./submit";

const MAX_HISTORY = 20; // сообщений на чат (гость + бот)
const BOOKING_TTL_MS = 30 * 60 * 1000; // незавершённая заявка «забывается» через 30 минут

// Индекс цен строится один раз при запуске Worker'а: во время запроса это не уложилось бы в лимит CPU.
getPriceIndex(knowledge);

export const MODE_BUTTONS = { bar: "🍺 Бар", translate: "🌐 Переводчик" } as const;

/** Кнопки режимов внизу чата. */
export const modeKeyboard = new Keyboard()
  .text(MODE_BUTTONS.bar)
  .text(MODE_BUTTONS.translate)
  .resized()
  .persistent();

export type BarDeps = { ai: Ai; db: D1Database; settings: BarSettings };

type Step = {
  state: object | null;
  reply: string;
  keyboard?: string[][];
  submit?: Booking;
  passThrough?: boolean;
};

function askModel(ai: Ai) {
  return async (messages: { role: string; content: string }[]): Promise<string> => {
    const result = await ai.run(MODEL, {
      messages: messages as Message[],
      temperature: 0.2,
      max_completion_tokens: 1500,
      chat_template_kwargs: { enable_thinking: false },
    });
    const text = result.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error("Workers AI вернул пустой ответ");
    return text;
  };
}

function replyWithStep(ctx: Context, step: Step) {
  const reply_markup = step.keyboard
    ? {
        keyboard: step.keyboard.map((row) => row.map((text) => ({ text }))),
        resize_keyboard: true,
        one_time_keyboard: true,
      }
    : modeKeyboard;
  return ctx.reply(step.reply, { reply_markup });
}

/** Возвращает false, если это не бронь и отвечать нужно обычным чатом. */
async function handleBooking(ctx: Context, deps: BarDeps, chat: Chat, text: string): Promise<boolean> {
  const chatId = ctx.chat!.id;
  const fresh = Date.now() - chat.bookingAt < BOOKING_TTL_MS;
  // Повторный /book начинает заявку заново.
  const state = text !== "/book" && fresh ? chat.booking : null;

  if (!state && text !== "/book" && !BOOKING_INTENT_RE.test(text)) return false;

  let step: Step;
  if (text === "/book") {
    step = startIntake() as Step;
  } else {
    await ctx.replyWithChatAction("typing");
    step = (await intakeTurn(state as never, text, almatyNow(), askModel(deps.ai))) as Step;
    if (step.passThrough) return false;
  }

  if (step.submit) {
    // Заявку могли уже отправить: Telegram повторяет сообщение, если не дождался ответа.
    if (!(await takeBooking(deps.db, chatId))) return true;
    const ok = await submitBooking(ctx.api, deps.db, deps.settings, step.submit, ctx.from);
    await replyWithStep(ctx, {
      state: null,
      reply: ok
        ? "Заявка отправлена администратору. Бронь считается подтверждённой после ответа администратора: мы свяжемся с вами по указанному телефону."
        : `Не получилось передать заявку. Пожалуйста, позвоните нам: ${PHONE}.`,
    });
    return true;
  }

  await updateChat(deps.db, chatId, { booking: step.state, bookingAt: Date.now() });
  await replyWithStep(ctx, step);
  return true;
}

async function answerGuest(ctx: Context, deps: BarDeps, chat: Chat, text: string): Promise<void> {
  await ctx.replyWithChatAction("typing");
  const history: Message[] = [...chat.history, { role: "user", content: text }];
  const system = buildSystemPrompt(knowledge);

  const { answer, violations, replaced } = await respondWithGuard({
    ask: askModel(deps.ai),
    system,
    history,
    guestText: text,
    knowledge,
    leaks: (candidate: string) => leaksInstructions(candidate, system),
    phone: PHONE,
  });
  if (violations.length > 0) {
    const codes = violations.map((v: { code: string }) => v.code).join(", ");
    console.warn(`Проверка ответа: ${replaced ? "ответ заменён заготовкой" : "отправлен как есть"}: ${codes}`);
  }

  history.push({ role: "assistant", content: answer });
  await updateChat(deps.db, ctx.chat!.id, { history: history.slice(-MAX_HISTORY) });
  await ctx.reply(answer.slice(0, 4096), { reply_markup: modeKeyboard });
}

export async function handleBarText(ctx: Context, deps: BarDeps, chat: Chat, text: string): Promise<void> {
  try {
    if (await handleBooking(ctx, deps, chat, text)) return;
    await answerGuest(ctx, deps, chat, text);
  } catch (error) {
    // Необработанная ошибка заставила бы Telegram присылать сообщение повторно.
    console.error("Ошибка в режиме бара", error);
    await ctx
      .reply(`Не получилось ответить. Попробуй чуть позже или позвони нам: ${PHONE}.`)
      .catch((replyError) => console.error("Не удалось сообщить об ошибке", replyError));
  }
}
