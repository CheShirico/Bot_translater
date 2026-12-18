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

/** consultant — подменный ответ /api/consultant сайта; без него консультант отвечает ошибкой, как будто его нет. */
function setup(answers: string[] = [], siteDown = false, consultant?: (body: any) => Response) {
  const run = vi.fn(async () => ({ choices: [{ message: { content: answers.shift() ?? "Ответ" } }] }));
  const shop = {
    fetch: vi.fn(async (url: string, init?: RequestInit) => {
      if (siteDown) return new Response("", { status: 503 });
      if (url.endsWith("/api/consultant")) return consultant ? consultant(JSON.parse(String(init?.body))) : new Response("", { status: 404 });
      return Response.json({ products });
    }),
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

  describe("консультант сайта", () => {
    const answer = (text: string) => () => Response.json({ answer: text, calls: [{ name: "find_products", args: {}, count: 2 }] });

    it("на сложный вопрос отвечает консультант сайта, а не своя модель", async () => {
      const consultant = vi.fn(answer("Для подарка подойдёт Барная ложка, 40 см за 2 400 ₸."));
      const { say, run } = setup([], false, consultant);
      await say("/shop");

      const [reply] = await say("что подарить бармену до 3000 тенге?");
      expect(reply).toContain("2 400 ₸");
      expect(run).not.toHaveBeenCalled();
      expect(consultant).toHaveBeenCalledWith({ question: "что подарить бармену до 3000 тенге?", history: [], user: "7" });
    });

    it("передаёт консультанту прошлые реплики разговора", async () => {
      const consultant = vi.fn(answer("Ещё есть Джиггер 30/60 мл за 3 200 ₸."));
      const { say } = setup([], false, consultant);
      await say("/start cobbler-shaker");

      await say("а что к нему подойдёт для начала?");
      const [{ history }] = consultant.mock.calls[0]! as unknown as [{ history: { role: string; content: string }[] }];
      expect(history).toHaveLength(1);
      expect(history[0]).toMatchObject({ role: "assistant" });
      expect(history[0]!.content).toContain("Коблер");
    });

    it("если консультант не ответил, отвечает своя модель", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { say, run } = setup(["Подойдёт Джиггер 30/60 мл за 3 200 ₸."], false, () => new Response("", { status: 429 }));
      await say("/shop");

      const [reply] = await say("что подарить бармену?");
      expect(reply).toContain("3 200 ₸");
      expect(run).toHaveBeenCalledOnce();
    });

    it("не показывает выдуманную цену консультанта", async () => {
      const { say } = setup(["Подойдёт Джиггер 30/60 мл за 3 200 ₸."], false, answer("Отдам за 999 ₸."));
      await say("/shop");

      const [reply] = await say("что подарить бармену?");
      expect(reply).not.toContain("999");
      expect(reply).toContain("3 200 ₸");
    });

    describe("статус заказа", () => {
      const statusCalls = [{ name: "get_order_status", args: {}, result: "Собран, ждёт выдачи или отправки" }];
      const withCalls = (text: string, calls: unknown[]) => () => Response.json({ answer: text, calls });

      it("сумму заказа из трёх разных товаров не отбрасывает: её берёт сайт из базы", async () => {
        const consultant = vi.fn(withCalls("Заказ №13: собран, ждёт выдачи. Сумма заказа 10 100 ₸.", statusCalls));
        const { say, run } = setup(["Ответ своей модели"], false, consultant);
        await say("/shop");

        const [reply] = await say("Статус заказа 13, телефон 8 000 000 00 01");
        expect(reply).toContain("10 100 ₸");
        expect(run).not.toHaveBeenCalled();
      });

      it("такую же сумму без get_order_status по-прежнему проверяет", async () => {
        const consultant = vi.fn(withCalls("Всё это обойдётся в 10 100 ₸.", [{ name: "find_products", args: {}, count: 3 }]));
        const { say, run } = setup(["Подойдёт Джиггер 30/60 мл за 3 200 ₸."], false, consultant);
        await say("/shop");

        const [reply] = await say("что подарить бармену?");
        expect(reply).not.toContain("10 100");
        expect(run).toHaveBeenCalledOnce();
      });

      it("в режиме бара вопрос о статусе заказа идёт консультанту сайта", async () => {
        const consultant = vi.fn(withCalls("Ваш заказ №1: принят, ждёт подтверждения по телефону.", statusCalls));
        const { say, run } = setup(["Ответ бара"], false, consultant);

        const [reply] = await say("Какой статус у заказа 1? Мой телефон 8 000 000 00 01");
        expect(reply).toContain("принят");
        expect(run).not.toHaveBeenCalled();
        expect(consultant).toHaveBeenCalledWith(expect.objectContaining({ question: "Какой статус у заказа 1? Мой телефон 8 000 000 00 01", user: "7" }));
      });

      it("в режиме бара ответ на просьбу назвать номер заказа тоже идёт консультанту", async () => {
        const consultant = vi
          .fn()
          .mockReturnValueOnce(Response.json({ answer: "Чтобы проверить статус вашего заказа, напишите его номер и телефон.", calls: [] }))
          .mockReturnValueOnce(Response.json({ answer: "Ваш заказ №1: принят, ждёт подтверждения по телефону.", calls: statusCalls }));
        const { say, run } = setup(["Ответ бара"], false, consultant);

        await say("Где мой заказ? Статус заказа подскажете?");
        const [reply] = await say("1, 8 000 000 00 01");
        expect(reply).toContain("принят");
        expect(consultant).toHaveBeenCalledTimes(2);
        expect(run).not.toHaveBeenCalled();
      });

      it("просьба заказать столик остаётся у бара", async () => {
        const consultant = vi.fn(withCalls("Ответ консультанта", []));
        const { say } = setup(["Ответ бара"], false, consultant);

        await say("Хочу заказать столик на 5 человек в пятницу");
        expect(consultant).not.toHaveBeenCalled();
      });
    });

    it("слишком длинный вопрос консультанту не отправляет", async () => {
      const consultant = vi.fn(answer("Ответ консультанта"));
      const { say } = setup(["Ответ своей модели за 3 200 ₸."], false, consultant);
      await say("/shop");

      await say("что подарить бармену? " + "очень ".repeat(100));
      expect(consultant).not.toHaveBeenCalled();
    });
  });
});
