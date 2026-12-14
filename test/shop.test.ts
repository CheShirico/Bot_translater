// Режим «Магазин» целиком: сообщения Telegram → бот → база, с подменным сайтом и моделью.
import { describe, expect, it, vi } from "vitest";
import { createBot } from "../src/bot";
import { findProducts } from "../src/shop/match";
import { fakeD1 } from "./d1";

const item = (id: string, name: string, category: string, price: number) => ({
  id,
  name,
  category,
  price,
  description: `Описание: ${name}.`,
});

const products = [
  item("cobbler-shaker", "Шейкер «Коблер», 500 мл", "Шейкеры", 8900),
  item("boston-shaker", "Шейкер «Бостон»", "Шейкеры", 11500),
  item("jigger", "Джиггер 30/60 мл", "Инструменты", 3200),
  item("bar-spoon", "Барная ложка, 40 см", "Инструменты", 2400),
  item("bar-mat", "Барный коврик 45×30 см", "Инструменты", 4500),
  item("rocks-glasses", "Бокалы «Рокс», 6 штук", "Бокалы", 12900),
  item("coupe-glasses", "Бокалы-купе, 4 штуки", "Бокалы", 9800),
  item("starter-set", "Набор «Старт»", "Наборы", 16900),
];

const names = (text: string) => findProducts(text, products).products.map((p) => p.id);

function setup(answers: string[] = [], siteDown = false) {
  const run = vi.fn(async () => ({ choices: [{ message: { content: answers.shift() ?? "Ответ" } }] }));
  const shop = {
    fetch: vi.fn(async () => (siteDown ? new Response("", { status: 503 }) : Response.json({ products }))),
  };
  const store = fakeD1();
  const bot = createBot("123:test", { run } as unknown as Ai, store.db, { adminChatIds: [] }, shop as unknown as Fetcher);
  bot.botInfo = { id: 123, is_bot: true, first_name: "Test", username: "test_bot" } as typeof bot.botInfo;

  const sent: { method: string; payload: Record<string, any> }[] = [];
  bot.api.config.use(async (_prev, method, payload) => {
    sent.push({ method, payload: payload as Record<string, any> });
    return { ok: true, result: method === "sendMessage" ? { message_id: 100 } : true } as never;
  });

  let updateId = 0;
  async function say(text: string) {
    const before = sent.length;
    const command = text.match(/^\/\w+/)?.[0];
    await bot.handleUpdate({
      update_id: ++updateId,
      message: {
        message_id: updateId,
        date: 0,
        chat: { id: 7, type: "private" },
        from: { id: 7, is_bot: false, first_name: "Гость" },
        text,
        entities: command ? [{ type: "bot_command", offset: 0, length: command.length }] : undefined,
      },
    } as never);
    return sent.slice(before).filter((call) => call.method === "sendMessage").map((call) => call.payload.text as string);
  }

  return { say, run, shop, store };
}

describe("поиск товара", () => {
  it("понимает разные формы слов", () => {
    expect(names("сколько стоит барная ложка?")).toEqual(["bar-spoon"]);
    expect(names("цена джиггера")).toEqual(["jigger"]);
    expect(names("почём шейкер Бостон")).toEqual(["boston-shaker"]);
    expect(names("есть шейкеры?")).toEqual(["cobbler-shaker", "boston-shaker"]);
    expect(names("нужен коврик")).toEqual(["bar-mat"]);
    expect(names("сколько стоят бокалы")).toEqual(["rocks-glasses", "coupe-glasses"]);
    expect(names("бокалы рокс")).toEqual(["rocks-glasses"]);
  });

  it("не путает посторонний вопрос с товаром", () => {
    expect(names("где вы находитесь?")).toEqual([]);
  });
});

describe("режим магазина", () => {
  it("на вопрос о цене отвечает точно и без модели", async () => {
    const { say, run } = setup();
    await say("🛒 Магазин");

    const [answer] = await say("Сколько стоит джиггер?");
    expect(answer).toContain("Джиггер 30/60 мл — 3 200 ₸");
    expect(run).not.toHaveBeenCalled();
  });

  it("показывает весь прайс", async () => {
    const { say } = setup();
    await say("/shop");

    const [answer] = await say("Что у вас есть?");
    for (const price of ["8 900 ₸", "3 200 ₸", "16 900 ₸"]) expect(answer).toContain(price);
  });

  it("открывает карточку по ссылке с сайта и помнит, о каком товаре речь", async () => {
    const { say, run, store } = setup(["Он стальной, цена 8 900 ₸."]);

    const [greeting, card] = await say("/start cobbler-shaker");
    expect(greeting).toContain("магазин");
    expect(card).toContain("8 900 ₸");

    await say("а из чего он сделан и подойдёт ли новичку?");
    const [, { messages }] = run.mock.calls[0]! as unknown as [string, { messages: { content: string }[] }];
    expect(messages[1]!.content).toContain("Коблер");
    expect(store.rows("chats")[0]).toMatchObject({ mode: "shop" });
  });

  it("не показывает выдуманную цену", async () => {
    const { say } = setup(["Отдадим за 999 ₸."]);
    await say("/shop");

    const [answer] = await say("сделаете скидку на джиггер, если заберу сегодня?");
    expect(answer).not.toContain("999");
    expect(answer).toContain("3 200 ₸");
  });

  it("отвечает об аксессуаре и в режиме бара", async () => {
    const { say, run } = setup();
    await say("/bar");

    const [answer] = await say("сколько стоит шейкер бостон");
    expect(answer).toContain("11 500 ₸");
    expect(run).not.toHaveBeenCalled();
  });

  it("если сайт недоступен, даёт ссылку и телефон", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { say } = setup([], true);
    await say("/shop");

    const [answer] = await say("цена джиггера");
    expect(answer).toContain("+7 705 168 79 69");
  });
});
