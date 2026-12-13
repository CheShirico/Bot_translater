-- Состояние чата: выбранный режим, история диалога с баром и незавершённая заявка.
CREATE TABLE chats (
  chat_id INTEGER PRIMARY KEY,
  mode TEXT NOT NULL DEFAULT 'translate',
  history TEXT NOT NULL DEFAULT '[]',
  booking TEXT,
  booking_at INTEGER NOT NULL DEFAULT 0
);

-- Принятые заявки на бронь. Содержит телефоны гостей.
CREATE TABLE bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created TEXT NOT NULL,
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  guests INTEGER NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  telegram TEXT NOT NULL,
  chat_id INTEGER
);
