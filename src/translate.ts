import type { Lang } from "./lang";

export async function translate(
  ai: Ai,
  text: string,
  source: Lang,
  target: Lang,
): Promise<string> {
  const result = await ai.run("@cf/meta/m2m100-1.2b", {
    text,
    source_lang: source,
    target_lang: target,
  });

  const translated = "translated_text" in result ? result.translated_text : undefined;
  if (!translated) throw new Error("Workers AI вернул пустой перевод");
  return translated;
}
