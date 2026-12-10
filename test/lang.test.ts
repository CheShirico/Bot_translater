import { describe, expect, it } from "vitest";
import { detectLang, targetsFor } from "../src/lang";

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

describe("targetsFor", () => {
  it("русский переводит на английский и казахский", () => {
    expect(targetsFor("ru")).toEqual(["en", "kk"]);
  });

  it("английский и казахский переводит на русский", () => {
    expect(targetsFor("en")).toEqual(["ru"]);
    expect(targetsFor("kk")).toEqual(["ru"]);
  });
});
