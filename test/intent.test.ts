import { describe, expect, it } from "vitest";
import { isDrawRequest } from "../src/intent";

describe("isDrawRequest", () => {
  it.each([
    "Нарисуй кота на крыше",
    "пожалуйста, нарисуйте горы",
    "Сгенерируй город ночью.",
    "Сделай мне картинку с морем",
    "Draw a red fox",
    "please create an image of a castle",
    "Мысықтың суретін сал",
    "тау суретин салып бер!",
  ])("это просьба нарисовать: %s", (text) => {
    expect(isDrawRequest(text)).toBe(true);
  });

  it.each([
    "Привет, как дела?",
    "Я нарисую тебе карту",
    "Он красиво рисует",
    "Сделай это завтра",
    "The drawer is open",
    "Бұл суретті кім салды?",
  ])("обычный текст для перевода: %s", (text) => {
    expect(isDrawRequest(text)).toBe(false);
  });
});
