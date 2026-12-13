import { MODEL as TEXT_MODEL } from "./translate";

// Самая дешёвая из поддерживаемых моделей картинок в Workers AI.
export const IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";
// Чем меньше шагов (от 1), тем дешевле и грубее картинка. 4 — значение по умолчанию.
const STEPS = 4;
const MAX_PROMPT_LENGTH = 2048;

const INSTRUCTIONS = [
  "You write prompts for an image generation model.",
  "The user's message, in Russian, English or Kazakh, says what picture they want.",
  "Turn it into an English prompt that describes the picture.",
  "Follow the request exactly: keep every subject, detail, number, colour, style and any text to be written.",
  "Drop words that only ask for a picture, such as 'draw'. Do not invent details that change the meaning.",
  "Reply with the prompt only.",
].join("\n");

/** Превращает просьбу пользователя в описание на английском: модель картинок понимает только его. */
async function toPrompt(ai: Ai, request: string): Promise<string> {
  const result = await ai.run(TEXT_MODEL, {
    messages: [
      { role: "system", content: INSTRUCTIONS },
      { role: "user", content: request },
    ],
    temperature: 0.2,
    max_completion_tokens: 1000,
    chat_template_kwargs: { enable_thinking: false },
  });

  const prompt = result.choices?.[0]?.message?.content?.trim();
  if (!prompt) throw new Error("Workers AI не составил описание картинки");
  return prompt;
}

/** Рисует то, о чём просят в тексте, и возвращает JPEG. */
export async function generateImage(ai: Ai, request: string): Promise<Uint8Array> {
  const prompt = await toPrompt(ai, request);

  const { image } = await ai.run(IMAGE_MODEL, {
    prompt: prompt.slice(0, MAX_PROMPT_LENGTH),
    steps: STEPS,
  });
  if (!image) throw new Error("Workers AI не вернул картинку");

  return Uint8Array.from(atob(image), (char) => char.charCodeAt(0));
}
