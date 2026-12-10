// Переносит токен бота из буфера обмена в .dev.vars, не показывая его: node scripts/set-token.mjs
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const file = new URL("../.dev.vars", import.meta.url);

const powershell = (command) =>
  execFileSync("powershell.exe", ["-NoProfile", "-Command", command], { encoding: "utf8" });

const token = powershell("Get-Clipboard -Raw").trim();

if (!/^\d+:[A-Za-z0-9_-]{30,}$/.test(token)) {
  console.error("В буфере обмена не токен бота. Скопируйте его у @BotFather и повторите.");
  process.exit(1);
}

const old = existsSync(file) ? readFileSync(file, "utf8") : "";
// Уже заданный секрет сохраняем, чтобы не пришлось заново настраивать webhook.
const secret = old.match(/^WEBHOOK_SECRET=(\S+)/m)?.[1] ?? randomBytes(32).toString("hex");

writeFileSync(file, `BOT_TOKEN=${token}\nWEBHOOK_SECRET=${secret}\n`);
powershell("Set-Clipboard -Value ' '");

console.log("Готово: токен и секрет webhook записаны в .dev.vars, буфер обмена очищен.");
