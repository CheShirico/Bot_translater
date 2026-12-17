# Бот The Old Bricks Bar: бар и магазин

Telegram-бот [@TOBricksBar_bot](https://t.me/TOBricksBar_bot) на Cloudflare Workers. В личном чате у него два режима, они
переключаются кнопками «🍺 Бар» (по умолчанию) и «🛒 Магазин». Голосовые сообщения (до 60 секунд) бот записывает
текстом (`🎤 …`) моделью `@cf/openai/whisper-large-v3-turbo` и отвечает на них.

## Режим «Магазин»

Отвечает покупателям интернет-магазина барных аксессуаров (https://reactvite.cheshirico.workers.dev):
цены и описания товаров, как заказать. Команда `/shop`.

- Товары и цены бот берёт у сайта (`/api/products`) через привязку `SHOP` в `wrangler.jsonc`, своего списка у него нет.
- На простой вопрос («сколько стоит джиггер») отвечает без модели. Свободные вопросы идут в модель,
  а ответ с ценой не из каталога заменяется списком товаров.
- Сайт открывает бота ссылками `?start=shop` и `?start=<id товара>`.
- Как ещё называют товары — `SYNONYMS` в `src/shop/match.ts`.

## Режим «Бар»

Помощник бара The Old Bricks Bar: отвечает про меню, цены, график и адрес, принимает заявки на бронь.

- База знаний — `src/bar/knowledge.md`. После правки нужна новая публикация.
- График для «открыто ли сейчас» — `HOURS` в `src/bar/schedule.js`.
- Ответы модели проверяет `src/bar/guard.js`: выдуманные цены, бюджет, утечка правил.
- Заявка (`/book` или «хочу забронировать») уходит администратору в Telegram (`ADMIN_CHAT_IDS`),
  в Google Таблицу (`SHEET_WEBHOOK_URL`, `SHEET_SECRET`) и всегда в базу D1. В базе лежат телефоны гостей.
- Команды: `/bar`, `/shop`, `/book`, `/reset`, `/id` (ID чата для `ADMIN_CHAT_IDS`).

Посмотреть принятые заявки:

```powershell
npx.cmd wrangler d1 execute translaterbot --remote --command "SELECT * FROM bookings ORDER BY id DESC LIMIT 20"
```

## Запуск

Нужны Node.js, аккаунт Cloudflare и токен бота от [@BotFather](https://t.me/BotFather).

1. Установите зависимости:

   ```powershell
   npm.cmd install
   ```

2. Скопируйте токен в буфер обмена и запустите скрипт. Он создаст `.dev.vars` с токеном и случайным
   `WEBHOOK_SECRET`, а буфер очистит:

   ```powershell
   node scripts/set-token.mjs
   ```

3. Войдите в Cloudflare:

   ```powershell
   npx.cmd wrangler login
   ```

4. Опубликуйте Worker. Команда покажет его адрес `https://...workers.dev`:

   ```powershell
   npm.cmd run deploy
   ```

5. Создайте таблицы в базе D1 (для своего аккаунта сначала `npx.cmd wrangler d1 create translaterbot`
   и впишите полученный `database_id` в `wrangler.jsonc`):

   ```powershell
   npx.cmd wrangler d1 migrations apply translaterbot --remote
   ```

   Настройки заявок из старого бота бара можно перенести без копирования вручную:

   ```powershell
   node scripts/import-bar-settings.mjs "../project 33 dz/.env"
   ```

6. Передайте секреты в Cloudflare:

   ```powershell
   npx.cmd wrangler secret bulk .dev.vars
   ```

7. Сообщите Telegram адрес из шага 4:

   ```powershell
   npm.cmd run set-webhook -- https://translaterbot.ВАШ-ПОДДОМЕН.workers.dev
   ```

После изменений в коде достаточно повторить `npm.cmd run deploy`. Если менялся список
`allowed_updates` в `scripts/set-webhook.mjs`, повторите и шаг 7.

## Проверки

```powershell
npm.cmd test
npm.cmd run typecheck
```

`npm.cmd run dev` запускает Worker локально. На Windows для этого нужен свежий
[Microsoft Visual C++ Redistributable](https://aka.ms/vs/17/release/vc_redist.x64.exe).

## Ограничения

- Не больше 1000 символов в сообщении и 60 секунд в голосовом.
- Распознавание казахской речи может ошибаться.
- Ботом может пользоваться любой, кто его найдёт. Бесплатный лимит Workers AI общий: 10 000 нейронов в сутки.
