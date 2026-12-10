import { describe, expect, it, vi } from "vitest";
import { createBot } from "../src/bot";

/** Прогоняет одно сообщение через бота, не обращаясь к Telegram и Workers AI. */
async function send(message: Record<string, unknown>, run = fakeRun()) {
  const bot = createBot("123:test", { run } as unknown as Ai);
  bot.botInfo = { id: 123, is_bot: true, first_name: "Test", username: "test_bot" } as typeof bot.botInfo;

  const replies: string[] = [];
  bot.api.config.use(async (_prev, _method, payload) => {
    replies.push((payload as { text: string }).text);
    return { ok: true, result: true } as never;
  });

  await bot.handleUpdate({
    update_id: 1,
    message: {
      message_id: 1,
      date: 0,
      chat: { id: 1, type: "private", first_name: "User" },
      from: { id: 1, is_bot: false, first_name: "User" },
      ...message,
    },
  } as Parameters<typeof bot.handleUpdate>[0]);

  return replies;
}

function fakeRun() {
  return vi.fn(async (_model: string, input: { source_lang: string; target_lang: string }) => ({
    translated_text: `${input.source_lang}>${input.target_lang}`,
  }));
}

describe("бот", () => {
  it("русский текст переводит на английский и казахский", async () => {
    expect(await send({ text: "Привет" })).toEqual(["🇬🇧 ru>en\n\n🇰🇿 ru>kk"]);
  });

  it("казахский текст переводит на русский", async () => {
    expect(await send({ text: "Сәлем" })).toEqual(["🇷🇺 kk>ru"]);
  });

  it("не переводит команду /start, а показывает справку", async () => {
    const run = fakeRun();
    const replies = await send(
      { text: "/start", entities: [{ type: "bot_command", offset: 0, length: 6 }] },
      run,
    );
    expect(replies[0]).toContain("Пришлите текст");
    expect(run).not.toHaveBeenCalled();
  });

  it("отклоняет слишком длинный текст", async () => {
    const run = fakeRun();
    const replies = await send({ text: "а".repeat(1001) }, run);
    expect(replies[0]).toContain("Слишком длинный");
    expect(run).not.toHaveBeenCalled();
  });

  it("сообщает об ошибке перевода, а не падает", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const run = vi.fn().mockRejectedValue(new Error("лимит исчерпан"));
    const replies = await send({ text: "Hello" }, run);
    expect(replies[0]).toContain("Не получилось перевести");
  });
});
