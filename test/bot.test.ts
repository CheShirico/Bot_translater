// Общее поведение бота: режим по умолчанию, справка и голосовые сообщения.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBot } from "../src/bot";
import { fakeD1 } from "./d1";

const chat = { id: 1, type: "private", first_name: "User" };
const from = { id: 1, is_bot: false, first_name: "User" };

afterEach(() => vi.unstubAllGlobals());

/** Прогоняет сообщения через бота, не обращаясь к Telegram и Workers AI. */
function setup(run = vi.fn(async () => ({ choices: [{ message: { content: "Ответ" } }] }))) {
  const store = fakeD1();
  const bot = createBot("123:test", { run } as unknown as Ai, store.db);
  bot.botInfo = { id: 123, is_bot: true, first_name: "Test", username: "test_bot" } as typeof bot.botInfo;

  const sent: { method: string; payload: Record<string, any> }[] = [];
  bot.api.config.use(async (_prev, method, payload) => {
    sent.push({ method, payload: payload as Record<string, any> });
    const result =
      method === "sendMessage" ? { message_id: 100 } : method === "getFile" ? { file_path: "voice/1.oga" } : true;
    return { ok: true, result } as never;
  });

  async function send(message: Record<string, unknown>) {
    const before = sent.length;
    await bot.handleUpdate({ update_id: 1, message: { message_id: 1, date: 0, chat, from, ...message } } as never);
    return sent.slice(before).filter((call) => call.method === "sendMessage").map((call) => call.payload);
  }

  const command = (text: string) => send({ text, entities: [{ type: "bot_command", offset: 0, length: text.length }] });

  return { send, command, run, store };
}

describe("бот", () => {
  it("на /start показывает два режима без переводчика", async () => {
    const { command, run } = setup();
    const [reply] = await command("/start");

    expect(reply!.text).toContain("два режима");
    expect(reply!.text).not.toContain("Переводчик");
    expect(reply!.reply_markup.keyboard.flat()).toEqual([{ text: "🍺 Бар" }, { text: "🛒 Магазин" }]);
    expect(run).not.toHaveBeenCalled();
  });

  it("без выбранного режима отвечает как бар", async () => {
    const { send, run } = setup();
    await send({ text: "Где вы находитесь?" });
    expect(run).toHaveBeenCalled();
  });

  it("чат, оставшийся в режиме переводчика, переходит в бар", async () => {
    const { send, store } = setup();
    await store.db.prepare("INSERT INTO chats (chat_id, mode) VALUES (?, ?)").bind(1, "translate").run();

    const [reply] = await send({ text: "Где вы находитесь?" });
    expect(reply!.text).toBe("Ответ");
  });

  it("отклоняет слишком длинный текст", async () => {
    const { send, run } = setup();
    const [reply] = await send({ text: "а".repeat(1001) });

    expect(reply!.text).toContain("Слишком длинный");
    expect(run).not.toHaveBeenCalled();
  });
});

describe("голосовое сообщение", () => {
  const voice = (duration: number) => ({ voice: { file_id: "f", file_unique_id: "u", duration } });
  const heard = (text: string, language: string) => ({ text, transcription_info: { language } });

  it("повторяет распознавание как казахское, если услышан другой язык", async () => {
    const answers = [heard("selem", "tr"), heard("сәлем", "kk")];
    const run = vi.fn(async (model: string) =>
      model.includes("whisper") ? answers.shift() : { choices: [{ message: { content: "Ответ" } }] },
    );
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("ogg")));

    const [transcript] = await setup(run as never).send(voice(5));

    expect((run.mock.calls[1] as unknown[])[1]).toMatchObject({ language: "kk" });
    expect(transcript!.text).toBe("🎤 сәлем");
  });

  it("не принимает слишком длинные записи", async () => {
    const { send, run } = setup();
    const [reply] = await send(voice(61));

    expect(reply!.text).toContain("Слишком длинная");
    expect(run).not.toHaveBeenCalled();
  });

  it("сообщает, если речь не разобрана", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("ogg")));
    const { send } = setup(vi.fn(async () => heard("", "ru")) as never);

    const replies = await send(voice(5));
    expect(replies.at(-1)!.text).toContain("Не разобрал");
  });
});
