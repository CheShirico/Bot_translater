// Переносит настройки заявок из .env старого бота бара в .dev.vars, не показывая значения:
// node scripts/import-bar-settings.mjs "../project 33 dz/.env"
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";

const NAMES = ["ADMIN_CHAT_IDS", "SHEET_WEBHOOK_URL", "SHEET_SECRET"];

const source = process.argv[2];
const target = new URL("../.dev.vars", import.meta.url);

if (!source || !existsSync(source)) {
  console.error('Укажите путь к старому файлу: node scripts/import-bar-settings.mjs "../project 33 dz/.env"');
  process.exit(1);
}
if (!existsSync(target)) {
  console.error("Сначала создайте .dev.vars: node scripts/set-token.mjs");
  process.exit(1);
}

const values = parseEnv(readFileSync(source, "utf8"));
const found = NAMES.filter((name) => values[name]);

// Остальные строки .dev.vars (токен и секрет webhook) не трогаем.
const kept = readFileSync(target, "utf8")
  .split(/\r?\n/)
  .filter((line) => line && !found.some((name) => line.startsWith(`${name}=`)));
writeFileSync(target, [...kept, ...found.map((name) => `${name}=${values[name]}`), ""].join("\n"));

console.log(found.length ? `Перенесено: ${found.join(", ")}` : "В старом файле нет настроек заявок.");
const missing = NAMES.filter((name) => !values[name]);
if (missing.length) console.log(`Не заданы в старом файле: ${missing.join(", ")}`);
