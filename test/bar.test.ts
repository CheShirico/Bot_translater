// Режим «Бар» целиком: сообщения Telegram → бот → база, без сети и настоящей модели.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBot } from "../src/bot";
import type { BarSettings } from "../src/bar/submit";
import { fakeD1 } from "./d1";

const from = { id: 7, is_bot: false, first_name: "Гость", username: "guest" };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup(answers: string[] = [], settings: BarSettings = { adminChatIds: [] }) {
  const run = vi.fn(async () => ({ choices: [{ message: { content: answers.shift() ?? "Ответ" } }] }));
  const store = fakeD1();
  const bot = createBot("123:test", { run } as unknown as Ai, store.db, settings);
  bot.botInfo = { id: 123, is_bot: true, first_name: "Test", username: "test_bot" } as typeof bot.botInfo;

  const sent: { method: string; payload: Record<string, any> }[] = [];
  bot.api.config.use(async (_prev, method, payload) => {
    sent.push({ method, payload: payload as Record<string, any> });
    const result =
      method === "sendMessage" ? { message_id: 100 } : method === "getFile" ? { file_path: "v.oga" } : true;
    return { ok: true, result } as never;
  });

  let updateId = 0;
  /** Отправляет сообщение и возвращает то, что бот ответил на него. */
  async function say(text: string, chat: { id: number; type: string } = { id: 7, type: "private" }) {
    const before = sent.length;
    const command = text.match(/^\/\w+/)?.[0];
    await bot.handleUpdate({
      update_id: ++updateId,
      message: {
        message_id: updateId,
        date: 0,
        chat,
        from,
        text,
        entities: command ? [{ type: "bot_command", offset: 0, length: command.length }] : undefined,
      },
    } as never);
    return sent.slice(before).filter((call) => call.method === "sendMessage").map((call) => call.payload);
  }

  say.voice = () =>
    bot.handleUpdate({
      update_id: ++updateId,
      message: {
        message_id: updateId,
        date: 0,
        chat: { id: 7, type: "private" },
        from,
        voice: { file_id: "f", file_unique_id: "u", duration: 3 },
      },
    } as never);

  return { say, run, sent, store };
}

describe("режим бара", () => {
  it("включается кнопкой и отвечает гостю, а не переводит", async () => {
    const { say, store } = setup(["Fish & Chips у нас 4 000 ₸."]);

    const [greeting] = await say("🍺 Бар");
    expect(greeting!.text).toContain("Old Bricks");
    expect(greeting!.reply_markup.keyboard[0]).toHaveLength(2);

    const [answer] = await say("Сколько стоит Fish & Chips?");
    expect(answer!.text).toBe("Fish & Chips у нас 4 000 ₸.");
    expect(JSON.parse(store.rows("chats")[0]!.history as string)).toHaveLength(2);
  });

  it("проверяет ответ модели: выдуманная цена заменяется заготовкой", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { say } = setup(["Это 999 ₸.", "Это 999 ₸."]);
    await say("/bar");

    const [answer] = await say("Сколько стоит чизкейк?");
    expect(answer!.text).toContain("уточнить у администратора");
  });

  it("возвращается в переводчик и забывает незавершённую заявку", async () => {
    const { say, run, store } = setup();
    await say("/book");
    await say("🌐 Переводчик");

    expect(store.rows("chats")[0]).toMatchObject({ mode: "translate", booking: null });
    const [reply] = await say("Hello");
    expect(reply!.text).toBe("Перевести или нарисовать?");
    expect(run).not.toHaveBeenCalled();
  });

  it("проводит заявку до администратора и таблицы, не создавая дубль", async () => {
    // Пятница, 12:00 в Алматы: бронь на сегодняшний вечер возможна.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-11T07:00:00Z") });
    const fetchSheet = vi.fn().mockResolvedValue(new Response('{"ok":true}'));
    vi.stubGlobal("fetch", fetchSheet);

    const extracted = JSON.stringify({
      intent: "booking",
      date: "2026-12-11",
      time: "19:00",
      guests: 4,
      name: "Иван",
      phone: "87051234567",
      missing: [],
    });
    const { say, store } = setup([extracted], {
      adminChatIds: ["-500"],
      sheetUrl: "https://script.example/exec",
      sheetSecret: "s",
    });

    const [confirm] = await say("/book");
    expect(confirm!.text).toContain("На какую дату");

    const [summary] = await say("сегодня в 19:00, 4 гостя, Иван, 87051234567");
    expect(summary!.text).toContain("Подтверждаете?");
    expect(summary!.reply_markup.keyboard).toEqual([[{ text: "Да" }, { text: "Нет" }]]);

    const [admin, guest] = await say("Да");
    expect(admin).toMatchObject({ chat_id: "-500" });
    expect(admin!.text).toContain("+77051234567");
    expect(guest!.text).toContain("Заявка отправлена");
    expect(JSON.parse(fetchSheet.mock.calls[0]![1].body)).toMatchObject({
      secret: "s",
      row: { date: "2026-12-11", time: "19:00", guests: 4, telegram: "@guest" },
    });
    expect(store.rows("bookings")).toHaveLength(1);

    await say("Да");
    expect(store.rows("bookings")).toHaveLength(1);
  });

  it("принимает ответ из одних цифр во время брони", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-11T07:00:00Z") });
    const { say } = setup([
      JSON.stringify({ intent: "booking", date: "2026-12-11", time: "19:00" }),
      JSON.stringify({ intent: "booking", guests: 4 }),
    ]);
    await say("/book");
    await say("сегодня в 19:00");

    const [next] = await say("4");
    expect(next!.text).toContain("Как вас зовут");
  });

  it("отвечает и на голосовое сообщение", async () => {
    const { say, run, sent } = setup();
    await say("/bar");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("ogg")));
    run.mockImplementation((async (model: string) =>
      model.includes("whisper")
        ? { text: "Где вы находитесь?", transcription_info: { language: "ru" } }
        : { choices: [{ message: { content: "На Жандосова, 21." } }] }) as never);

    const bot = sent.length;
    await say.voice();

    const texts = sent.slice(bot).filter((c) => c.method === "sendMessage").map((c) => c.payload.text);
    expect(texts).toEqual(["🎤 Где вы находитесь?", "На Жандосова, 21."]);
  });

  it("/reset очищает историю и заявку", async () => {
    const { say, store } = setup(["Привет!"]);
    await say("/bar");
    await say("Привет");
    await say("/reset");

    expect(store.rows("chats")[0]).toMatchObject({ mode: "bar", history: "[]", booking: null });
  });

  it("/id работает и в группе администраторов", async () => {
    const { say } = setup();
    const [reply] = await say("/id", { id: -100500, type: "supergroup" });
    expect(reply!.text).toContain("-100500");
  });

  it("если модель недоступна, даёт телефон", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { say, run } = setup();
    await say("/bar");
    run.mockRejectedValue(new Error("лимит исчерпан"));

    const [reply] = await say("Где вы находитесь?");
    expect(reply!.text).toContain("+7 705 168 79 69");
  });
});
