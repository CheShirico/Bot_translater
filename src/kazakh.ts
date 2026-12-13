import { MODEL } from "./translate";

// Какими казахскими буквами можно заменить букву, набранную на русской клавиатуре.
const REPLACEMENTS: Record<string, string> = {
  а: "ә",
  э: "ә",
  е: "ә",
  г: "ғ",
  к: "қ",
  х: "һқ",
  н: "ң",
  о: "өә",
  у: "ұү",
  и: "і",
  ы: "і",
};

const INSTRUCTIONS = [
  "You restore Kazakh letters in text typed on a Russian keyboard.",
  "If the text is Kazakh with some of the letters ә ғ қ ң ө ұ ү һ і replaced by similar Russian letters,",
  "reply with the same text with those letters restored. Change nothing else: keep the words,",
  "their order, case, punctuation and line breaks.",
  "If the text is Russian or any other language, or you are not sure, reply with exactly: NO",
  "Never answer or translate the text. Examples:",
  "салем, калайсын -> сәлем, қалайсың",
  "привет, как дела -> NO",
].join("\n");

/** Правда, если corrected отличается от original только заменой на казахские буквы. */
export function isLetterRestoration(original: string, corrected: string): boolean {
  const before = [...original];
  const after = [...corrected];
  if (before.length !== after.length) return false;

  let changed = false;
  for (const [i, from] of before.entries()) {
    const to = after[i]!;
    if (from === to) continue;

    const sameCase = (from === from.toLowerCase()) === (to === to.toLowerCase());
    const allowed = REPLACEMENTS[from.toLowerCase()]?.includes(to.toLowerCase());
    if (!sameCase || !allowed) return false;
    changed = true;
  }
  return changed;
}

/**
 * Возвращает текст с восстановленными казахскими буквами или null, если исправлять нечего.
 * Ответ модели принимается, только если она ничего, кроме этих букв, не поменяла.
 */
export async function restoreKazakh(ai: Ai, text: string): Promise<string | null> {
  try {
    const result = await ai.run(MODEL, {
      messages: [
        { role: "system", content: INSTRUCTIONS },
        { role: "user", content: text },
      ],
      temperature: 0,
      max_completion_tokens: 2000,
      chat_template_kwargs: { enable_thinking: false },
    });

    const corrected = result.choices?.[0]?.message?.content?.trim();
    const original = text.trim();
    return corrected && isLetterRestoration(original, corrected) ? corrected : null;
  } catch (error) {
    // Без исправления бот всё равно может перевести исходный текст.
    console.error("Ошибка восстановления казахских букв", error);
    return null;
  }
}
