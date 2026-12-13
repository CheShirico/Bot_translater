import { describe, expect, it } from "vitest";
import { detectLang } from "../src/lang";

describe("detectLang", () => {
  it.each([
    ["Привет, как дела?", "ru"],
    ["Hello, how are you? I think this is high.", "en"],
    ["Сәлем, қалайсың?", "kk"],
    ["ІЗДЕУ", "kk"],
    ["Купил новый iPhone", "ru"],
  ])("%s → %s", (text, lang) => {
    expect(detectLang(text)).toBe(lang);
  });

  it("возвращает null, если букв нет", () => {
    expect(detectLang("123 👍 !?")).toBeNull();
  });
});
