// Товары и цены берутся у сайта магазина, чтобы не держать второй список в боте.

export const SHOP_URL = "https://reactvite.cheshirico.workers.dev";

export type Product = {
  id: string;
  name: string;
  description: string;
  category: string;
  /** Цена в тенге. */
  price: number;
};

function isProduct(value: unknown): value is Product {
  const item = value as Partial<Product> | null;
  return (
    typeof item?.id === "string" &&
    typeof item.name === "string" &&
    typeof item.description === "string" &&
    typeof item.category === "string" &&
    Number.isInteger(item.price)
  );
}

/** shop — привязка к Worker'у сайта (services в wrangler.jsonc). */
export async function loadProducts(shop: Fetcher): Promise<Product[]> {
  const response = await shop.fetch(`${SHOP_URL}/api/products`);
  if (!response.ok) throw new Error(`Сайт не отдал каталог: ${response.status}`);

  const body = (await response.json()) as { products?: unknown };
  if (!Array.isArray(body.products) || body.products.length === 0 || !body.products.every(isProduct)) {
    throw new Error("Сайт вернул каталог в неизвестном формате");
  }
  return body.products;
}

export const formatPrice = (price: number) => `${String(price).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} ₸`;
