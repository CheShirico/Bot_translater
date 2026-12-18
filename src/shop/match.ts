// Поиск товара по словам из вопроса: без модели, поэтому цена всегда точная.
import type { Product } from "./catalog";

// Как ещё называют товары. Для нового товара достаточно слов из его названия.
const SYNONYMS: Record<string, string[]> = {
  jigger: ["джигер", "мерник"],
  strainer: ["ситечко", "ситечки", "стрейнер"],
  muddler: ["толкушка"],
  pourers: ["гейзер", "дозатор"],
  "rocks-glasses": ["стакан"],
};

// Слова из названий, по которым товар не отличить.
const NAME_NOISE = new Set(["барный", "барная", "барные", "штук"]);

// Слова, которые не меняют смысл вопроса «сколько стоит такой-то товар».
const FILLER = new Set(
  (
    "сколько стоит стоят стоимость цена цены цену почем чем есть вас вам нас какой какая какие какую каков " +
    "покажи покажите мне хочу хотим купить куплю нужен нужна нужно нужны про расскажи расскажите " +
    "тенге барный барная барные барную пожалуйста привет здравствуйте добрый день вечер " +
    "это такой такая такие интересует интересуют продаете имеется наличии сайте магазине товар товары"
  ).split(" "),
);

export const words = (text: string): string[] => text.toLowerCase().replaceAll("ё", "е").match(/[a-zа-я]+/g) ?? [];

/** «ложку» и «ложка», «бокалы» и «бокал»: сравниваем начало слова и близкую длину. */
function sameWord(word: string, keyword: string): boolean {
  const stem = keyword.slice(0, Math.max(4, keyword.length - 2));
  return word.startsWith(stem) && Math.abs(word.length - keyword.length) <= 3;
}

// Слово категории («бокалы», «набор») из названия не считается: по нему нужны все товары категории.
const keywords = (product: Product) => {
  const category = words(product.category);
  const own = words(product.name).filter((w) => w.length >= 4 && !NAME_NOISE.has(w) && !category.some((c) => sameWord(w, c)));
  return [...new Set([...own, ...(SYNONYMS[product.id] ?? [])])];
};

export type Match = {
  products: Product[];
  /** В сообщении нет ничего, кроме названия товара и вопроса о цене. */
  simple: boolean;
};

export function findProducts(text: string, products: Product[]): Match {
  const asked = words(text).filter((word) => word.length >= 3);
  const used = new Set<string>();
  const scored = products.map((product) => {
    const own = [...keywords(product), ...words(product.category)];
    const hits = asked.filter((word) => own.some((keyword) => sameWord(word, keyword)));
    hits.forEach((word) => used.add(word));
    // Слово из названия весит больше слова из категории: «шейкер бостон» — это один товар.
    const score = hits.reduce((sum, word) => sum + (keywords(product).some((k) => sameWord(word, k)) ? 2 : 1), 0);
    return { product, score };
  });

  const best = Math.max(0, ...scored.map((item) => item.score));
  const found = best ? scored.filter((item) => item.score === best).map((item) => item.product) : [];
  // Цифры значат количество или размер: на такой вопрос отвечает модель.
  const simple = found.length > 0 && !/\d/.test(text) && asked.every((word) => used.has(word) || FILLER.has(word));
  return { products: found, simple };
}

/** Однозначные названия аксессуаров: о них отвечаем и в режиме бара, в меню таких слов нет. */
export const SHOP_WORDS = /шейкер|джиг+ер|стрейнер|мадлер|гейзер|коврик|барн\S+ ложк/i;

/**
 * Вопрос о статусе заказа или его номер: отвечает консультант сайта, в режиме бара таких слов тоже нет.
 * Той же проверкой узнаём, что консультант только что просил назвать номер заказа.
 */
export const ORDER_WORDS = /(?:статус|номер)\w*\s+(?:\S+\s+)?заказ|заказ\w*\s*(?:№|#)\s*\d+/i;

export const WANTS_CATALOG = /каталог|ассортимент|прайс|все товары|что (у вас )?(есть|продаете|продаёте)|какие (есть )?товары/i;
