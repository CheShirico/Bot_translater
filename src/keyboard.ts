import { Keyboard } from "grammy";

export const MODE_BUTTONS = { bar: "🍺 Бар", shop: "🛒 Магазин" } as const;

/** Кнопки режимов внизу чата. */
export const modeKeyboard = new Keyboard()
  .text(MODE_BUTTONS.bar)
  .text(MODE_BUTTONS.shop)
  .resized()
  .persistent();
