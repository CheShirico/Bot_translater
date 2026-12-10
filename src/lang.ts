export type Lang = "ru" | "en" | "kk";

// Буквы казахского алфавита, которых нет в русском.
const KAZAKH_LETTERS = /[әғқңөұүһі]/i;

/** Определяет язык по алфавиту. Возвращает null, если в тексте нет букв. */
export function detectLang(text: string): Lang | null {
  if (KAZAKH_LETTERS.test(text)) return "kk";

  const cyrillic = text.match(/\p{Script=Cyrillic}/gu)?.length ?? 0;
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0;
  if (cyrillic === 0 && latin === 0) return null;

  return cyrillic >= latin ? "ru" : "en";
}

/** Русский переводим на оба языка, остальные два — на русский. */
export function targetsFor(source: Lang): Lang[] {
  return source === "ru" ? ["en", "kk"] : ["ru"];
}
