# Бот-переводчик

Telegram-бот на Cloudflare Workers. Переводит сообщения в личном чате:

| Прислали  | Получаете             |
| --------- | --------------------- |
| русский   | английский и казахский |
| английский | русский              |
| казахский | русский               |

Перевод делает модель `@cf/meta/m2m100-1.2b` из Workers AI.

## Запуск

Нужны Node.js, аккаунт Cloudflare и токен бота от [@BotFather](https://t.me/BotFather).

1. Установите зависимости:

   ```powershell
   npm install
   ```

2. Скопируйте токен в буфер обмена и запустите скрипт. Он создаст `.dev.vars` с токеном и случайным
   `WEBHOOK_SECRET`, а буфер очистит:

   ```powershell
   node scripts/set-token.mjs
   ```

3. Войдите в Cloudflare:

   ```powershell
   npx wrangler login
   ```

4. Опубликуйте Worker. Команда покажет его адрес `https://...workers.dev`:

   ```powershell
   npm run deploy
   ```

5. Передайте секреты в Cloudflare:

   ```powershell
   npx wrangler secret bulk .dev.vars
   ```

6. Сообщите Telegram адрес из шага 4:

   ```powershell
   npm run set-webhook -- https://translaterbot.ВАШ-ПОДДОМЕН.workers.dev
   ```

После изменений в коде достаточно повторить `npm run deploy`.

## Проверки

```powershell
npm test
npm run typecheck
```

`npm run dev` запускает Worker локально. На Windows для этого нужен свежий
[Microsoft Visual C++ Redistributable](https://aka.ms/vs/17/release/vc_redist.x64.exe).

## Ограничения

- Язык определяется по буквам. Казахский текст без букв `ә ғ қ ң ө ұ ү һ і` будет принят за русский.
- Латиница всегда считается английским.
- Не больше 1000 символов в сообщении.
- Ботом может пользоваться любой, кто его найдёт. Бесплатный лимит Workers AI общий: 10 000 нейронов в сутки.
