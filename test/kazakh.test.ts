import { describe, expect, it, vi } from "vitest";
import { isLetterRestoration, restoreKazakh } from "../src/kazakh";

const aiReturning = (content: string) =>
  ({ run: vi.fn().mockResolvedValue({ choices: [{ message: { content } }] }) }) as unknown as Ai;

describe("isLetterRestoration", () => {
  it.each([
    ["салем", "сәлем"],
    ["Калайсын?", "Қалайсың?"],
    ["кун, узак жол", "күн, ұзақ жол"],
    ["Отирик", "Өтірік"],
  ])("%s → %s принимается", (original, corrected) => {
    expect(isLetterRestoration(original, corrected)).toBe(true);
  });

  it.each([
    ["ничего не изменилось", "салем", "салем"],
    ["модель перевела", "салем", "привет"],
    ["модель ответила NO", "привет", "NO"],
    ["модель добавила слово", "салем", "сәлем досым"],
    ["изменился регистр", "салем", "Сәлем"],
    ["замена не на казахскую букву", "кот", "кит"],
  ])("отклоняется: %s", (_reason, original, corrected) => {
    expect(isLetterRestoration(original, corrected)).toBe(false);
  });
});

describe("restoreKazakh", () => {
  it("возвращает исправленный текст", async () => {
    expect(await restoreKazakh(aiReturning("рақмет"), "ракмет")).toBe("рақмет");
  });

  it("возвращает null для русского текста", async () => {
    expect(await restoreKazakh(aiReturning("NO"), "спасибо")).toBeNull();
  });

  it("возвращает null, если модель недоступна", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const ai = { run: vi.fn().mockRejectedValue(new Error("лимит")) } as unknown as Ai;
    expect(await restoreKazakh(ai, "салем")).toBeNull();
  });
});
