import { describe, expect, it, vi } from "vitest";
import { createBot } from "../src/bot";
import { fakeD1 } from "./d1";

const chat = { id: 1, type: "private", first_name: "User" };
const from = { id: 1, is_bot: false, first_name: "User" };

type Call = { method: string; payload: Record<string, any> };

/** Прогоняет одно обновление через бота, не обращаясь к Telegram и Workers AI. */
async function handle(
  update: Record<string, unknown>,
  run = fakeRun(),
  results: Record<string, unknown> = {},
) {
  const bot = createBot("123:test", { run } as unknown as Ai, fakeD1().db);
  bot.botInfo = { id: 123, is_bot: true, first_name: "Test", username: "test_bot" } as typeof bot.botInfo;

  const calls: Call[] = [];
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload: payload as Call["payload"] });
    return { ok: true, result: results[method] ?? (method === "sendMessage" ? { message_id: 100 + calls.length } : true) } as never;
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

/** Подменяет Workers AI для картинок: переводит в "a house" и отдаёт «JPEG». */
function fakeImageRun() {
  return vi.fn(async (model: string, _input: unknown) =>
    model.includes("flux")
      ? { image: btoa("jpeg") }
      : { choices: [{ message: { content: "a house" } }] },
  );
}

describe("голосовое сообщение", () => {
  const voice = (duration: number) => ({ voice: { file_id: "f", file_unique_id: "u", duration } });

  /** Отвечает вместо Telegram и на getFile, и на скачивание самого файла. */
  async function sendVoice(run: ReturnType<typeof vi.fn>, duration = 5) {
    const download = vi.fn().mockResolvedValue(new Response("ogg"));
    vi.stubGlobal("fetch", download);
    try {
      const calls = await handle(
        { message: { message_id: 1, date: 0, chat, from, ...voice(duration) } },
        run as never,
        { getFile: { file_id: "f", file_unique_id: "u", file_path: "voice/1.oga" } },
      );
      return { calls, download };
    } finally {
      vi.unstubAllGlobals();
    }
  }

  const heard = (text: string, language: string) => ({ text, transcription_info: { language } });

  it("расшифровывает и вешает кнопки на расшифровку", async () => {
    const run = vi.fn().mockResolvedValue(heard(" Сәлем ", "kk"));
    const { calls, download } = await sendVoice(run);

    expect(download).toHaveBeenCalledWith("https://api.telegram.org/file/bot123:test/voice/1.oga");
    expect(run.mock.calls[0]![1]).toMatchObject({ audio: btoa("ogg"), task: "transcribe" });
    expect(run).toHaveBeenCalledTimes(1);

    const [, , text, choose] = calls;
    expect(text!.payload.text).toBe("🎤 Сәлем");
    expect(buttons(choose!)).toEqual(["to:en", "to:kk", "to:ru", "image"]);
  });

  it("повторяет распознавание как казахское, если услышан другой язык", async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce(heard("selem", "tr"))
      .mockResolvedValueOnce(heard("сәлем", "kk"));
    const { calls } = await sendVoice(run);

    expect(run.mock.calls[1]![1]).toMatchObject({ language: "kk" });
    expect(calls[2]!.payload.text).toBe("🎤 сәлем");
  });

  it("не принимает слишком длинные записи", async () => {
    const run = vi.fn();
    const { calls } = await sendVoice(run, 61);

    expect(calls[0]!.payload.text).toContain("Слишком длинная");
    expect(run).not.toHaveBeenCalled();
  });

  it("сообщает, если речь не разобрана", async () => {
    const { calls } = await sendVoice(vi.fn().mockResolvedValue(heard("", "ru")));
    expect(calls.at(-1)!.payload.text).toContain("Не разобрал");
  });

  it("на голосовую просьбу нарисовать присылает расшифровку и картинку", async () => {
    const run = vi.fn(async (model: string) => {
      if (model.includes("whisper")) return heard("Нарисуй кота", "ru");
      if (model.includes("flux")) return { image: btoa("jpeg") };
      return { choices: [{ message: { content: "a cat" } }] };
    });
    const { calls } = await sendVoice(run as never);

    expect(calls.map((c) => c.method).slice(2)).toEqual(["sendMessage", "sendChatAction", "sendPhoto"]);
  });

  it("переводит расшифровку без пометки", async () => {
    const calls = await press("to:ru", "🎤 сәлем", "Перевести или нарисовать?");
    expect(calls[1]!.payload.text).toBe("🇷🇺 сәлем → Russian");
  });
});

describe("картинка", () => {
  it("по кнопке составляет описание, рисует и отвечает фото", async () => {
    const run = fakeImageRun();
    const calls = await press("image", "Дом", "Перевести или нарисовать?", run as never);

    expect(calls.map((c) => c.method)).toEqual(["answerCallbackQuery", "sendChatAction", "sendPhoto"]);
    expect(run.mock.calls[0]![1]).toMatchObject({ messages: [{}, { content: "Дом" }] });
    expect(run.mock.calls[1]![1]).toMatchObject({ prompt: "a house" });
    expect(calls[2]!.payload.reply_parameters).toEqual({ message_id: 1 });
  });

  it("на «нарисуй…» рисует сразу, без кнопок и проверки букв", async () => {
    const run = fakeImageRun();
    const calls = await send({ text: "Нарисуй дом у реки" }, run as never);

    expect(calls.map((c) => c.method)).toEqual(["sendChatAction", "sendPhoto"]);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[0]![1]).toMatchObject({ messages: [{}, { content: "Нарисуй дом у реки" }] });
  });

  it("сообщает, если нарисовать не получилось", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const run = vi.fn().mockRejectedValue(new Error("лимит исчерпан"));
    const calls = await send({ text: "draw a cat" }, run);

    expect(calls.at(-1)!.payload.text).toContain("Не получилось нарисовать");
  });
});

describe("бот", () => {
  it.each(["Дом", "Hello", "Сәлем"])("на «%s» предлагает три языка и картинку", async (text) => {
    const [reply] = await send({ text });

    expect(reply.payload.reply_parameters).toEqual({ message_id: 1 });
    expect(buttons(reply)).toEqual(["to:en", "to:kk", "to:ru", "image"]);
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
    expect(reply.payload.text).toContain("три режима");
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
