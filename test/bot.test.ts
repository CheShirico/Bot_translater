import { describe, expect, it, vi } from "vitest";
import { createBot } from "../src/bot";

const chat = { id: 1, type: "private", first_name: "User" };
const from = { id: 1, is_bot: false, first_name: "User" };

type Call = { method: string; payload: Record<string, any> };

/** Прогоняет одно обновление через бота, не обращаясь к Telegram и Workers AI. */
async function handle(update: Record<string, unknown>, run = fakeRun()) {
  const bot = createBot("123:test", { run } as unknown as Ai);
  bot.botInfo = { id: 123, is_bot: true, first_name: "Test", username: "test_bot" } as typeof bot.botInfo;

  const calls: Call[] = [];
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload: payload as Call["payload"] });
    return { ok: true, result: method === "sendMessage" ? { message_id: 100 + calls.length } : true } as never;
  });

  await bot.handleUpdate({ update_id: 1, ...update } as Parameters<typeof bot.handleUpdate>[0]);
  return calls;
}

function send(message: Record<string, unknown>, run = fakeRun()) {
  return handle({ message: { message_id: 1, date: 0, chat, from, ...message } }, run);
}

/** Нажатие кнопки под ответом бота на сообщение с текстом original. */
function press(data: string, original: string | undefined, shown: string, run = fakeRun()) {
  const reply_to_message = original ? { message_id: 1, date: 0, chat, from, text: original } : undefined;
  return handle(
    {
      callback_query: {
        id: "q",
        from,
        chat_instance: "c",
        data,
        message: { message_id: 2, date: 1, chat, text: shown, reply_to_message },
      },
    },
    run,
  );
}

/** Подменяет Workers AI: restored — ответ на проверку букв, content — перевод. */
function fakeRun({ restored = "NO", content }: { restored?: string; content?: string } = {}) {
  return vi.fn(async (_model: string, input: { messages: { content: string }[] }) => {
    const [system, user] = input.messages;
    const target = system.content.match(/into (\w+)\./)?.[1];
    const answer = target ? (content ?? `${user.content} → ${target}`) : restored;
    return { choices: [{ message: { content: answer } }] };
  });
}

const buttons = (call: Call) =>
  call.payload.reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data);

describe("бот", () => {
  it.each(["Дом", "Hello", "Сәлем"])("на «%s» предлагает три языка", async (text) => {
    const [reply] = await send({ text });

    expect(reply.payload.reply_parameters).toEqual({ message_id: 1 });
    expect(buttons(reply)).toEqual(["to:en", "to:kk", "to:ru"]);
  });

  it("исправляет казахские буквы и вешает кнопки на исправленный текст", async () => {
    const [fixed, choose] = await send({ text: "салем" }, fakeRun({ restored: "сәлем" }));

    expect(fixed.payload.text).toBe("✏️ сәлем");
    expect(fixed.payload.reply_parameters).toEqual({ message_id: 1 });
    expect(choose.payload.reply_parameters).toEqual({ message_id: 101 });
  });

  it("не показывает исправление, если модель изменила слова", async () => {
    const calls = await send({ text: "салем" }, fakeRun({ restored: "привет" }));
    expect(calls).toHaveLength(1);
  });

  it("не проверяет буквы в латинице", async () => {
    const run = fakeRun();
    await send({ text: "Hello" }, run);
    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    ["to:en", "🇬🇧 Дом → English"],
    ["to:kk", "🇰🇿 Дом → Kazakh"],
    ["to:ru", "🇷🇺 Дом → Russian"],
  ])("кнопка %s заменяет сообщение переводом и оставляет кнопки", async (data, expected) => {
    const calls = await press(data, "Дом", "Выберите язык перевода:");

    expect(calls.map((c) => c.method)).toEqual(["answerCallbackQuery", "editMessageText"]);
    expect(calls[1].payload.text).toBe(expected);
    expect(calls[1].payload.reply_markup).toBeDefined();
  });

  it("переводит исправленный текст без пометки", async () => {
    const calls = await press("to:ru", "✏️ сәлем", "Выберите язык перевода:");
    expect(calls[1].payload.text).toBe("🇷🇺 сәлем → Russian");
  });

  it("не редактирует сообщение, если перевод уже показан", async () => {
    const calls = await press("to:kk", "Дом", "🇰🇿 Үй", fakeRun({ content: "Үй" }));
    expect(calls.map((c) => c.method)).toEqual(["answerCallbackQuery"]);
  });

  it("просит прислать текст заново, если исходное сообщение удалено", async () => {
    const run = fakeRun();
    const [answer] = await press("to:kk", undefined, "Выберите язык перевода:", run);

    expect(answer.payload.text).toContain("ещё раз");
    expect(run).not.toHaveBeenCalled();
  });

  it("не переводит команду /start, а показывает справку", async () => {
    const run = fakeRun();
    const [reply] = await send(
      { text: "/start", entities: [{ type: "bot_command", offset: 0, length: 6 }] },
      run,
    );
    expect(reply.payload.text).toContain("Пришлите текст");
    expect(run).not.toHaveBeenCalled();
  });

  it("отклоняет слишком длинный текст", async () => {
    const run = fakeRun();
    const [reply] = await send({ text: "а".repeat(1001) }, run);
    expect(reply.payload.text).toContain("Слишком длинный");
    expect(run).not.toHaveBeenCalled();
  });

  it("сообщает об ошибке перевода, а не падает", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const run = vi.fn().mockRejectedValue(new Error("лимит исчерпан"));
    const calls = await press("to:ru", "Hello", "Выберите язык перевода:", run);
    expect(calls[1].payload.text).toContain("Не получилось перевести");
  });
});
