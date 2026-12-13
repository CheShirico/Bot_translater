// Сообщает Telegram адрес Worker'а: npm run set-webhook -- https://<имя>.workers.dev
const { BOT_TOKEN, WEBHOOK_SECRET } = process.env;
const url = process.argv[2];

if (!BOT_TOKEN || !WEBHOOK_SECRET) {
  console.error("Заполните BOT_TOKEN и WEBHOOK_SECRET в файле .dev.vars");
  process.exit(1);
}
if (!url?.startsWith("https://")) {
  console.error("Укажите адрес Worker'а: npm run set-webhook -- https://<имя>.workers.dev");
  process.exit(1);
}

const response = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/setWebhook`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    url,
    secret_token: WEBHOOK_SECRET,
    // callback_query — нажатия на кнопки под сообщениями.
    allowed_updates: ["message", "callback_query"],
  }),
});

const result = await response.json();
console.log(result.ok ? "Webhook установлен" : `Ошибка: ${result.description}`);
process.exitCode = result.ok ? 0 : 1;
