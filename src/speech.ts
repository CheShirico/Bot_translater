export const SPEECH_MODEL = "@cf/openai/whisper-large-v3-turbo";

const EXPECTED_LANGUAGES = ["ru", "en", "kk"];

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  // По частям: у String.fromCharCode есть предел на число аргументов.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** Возвращает текст голосового сообщения или пустую строку, если речь не разобрана. */
export async function transcribe(ai: Ai, audio: Uint8Array): Promise<string> {
  const input = { audio: toBase64(audio), task: "transcribe", vad_filter: true };
  let result = await ai.run(SPEECH_MODEL, input);

  // Казахскую речь модель иногда принимает за родственный язык, например турецкий или татарский.
  const language = result.transcription_info?.language;
  if (language && !EXPECTED_LANGUAGES.includes(language)) {
    result = await ai.run(SPEECH_MODEL, { ...input, language: "kk" });
  }

  return result.text?.trim() ?? "";
}
