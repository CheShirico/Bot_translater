import { Keyboard } from "grammy";

export const MODE_BUTTONS = { bar: "🍺 Бар", translate: "🌐 Переводчик", shop: "🛒 Магазин" } as const;

/** Кнопки режимов внизу чата. */
export const modeKeyboard = new Keyboard()
  .text(MODE_BUTTONS.bar)
  .text(MODE_BUTTONS.translate)
  .row()
  .text(MODE_BUTTONS.shop)
  .resized()
  .persistent();
