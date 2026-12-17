// Всё, что бот помнит между сообщениями: Workers не хранит состояние в памяти, поэтому оно лежит в D1.

export type Mode = "bar" | "shop";
export type Message = { role: "user" | "assistant"; content: string };

export type Chat = {
  mode: Mode;
  history: Message[];
  /** Незавершённая заявка на бронь (состояние из bookingIntake.js) или null. */
  booking: object | null;
  bookingAt: number;
};

export type BookingRow = {
  created: string;
  date: string;
  time: string;
  guests: number;
  name: string;
  phone: string;
  telegram: string;
  chatId: number | null;
};

const COLUMNS: Record<keyof Chat, string> = {
  mode: "mode",
  history: "history",
  booking: "booking",
  bookingAt: "booking_at",
};

const emptyChat = (): Chat => ({ mode: "bar", history: [], booking: null, bookingAt: 0 });

export async function loadChat(db: D1Database, chatId: number): Promise<Chat> {
  const row = await db
    .prepare("SELECT mode, history, booking, booking_at FROM chats WHERE chat_id = ?")
    .bind(chatId)
    .first<{ mode: string; history: string; booking: string | null; booking_at: number }>();
  if (!row) return emptyChat();

  return {
    // в базе остались чаты со снятым режимом «translate»: для них это бар
    mode: row.mode === "shop" ? "shop" : "bar",
    history: JSON.parse(row.history),
    booking: row.booking ? JSON.parse(row.booking) : null,
    bookingAt: row.booking_at,
  };
}

/** Меняет только переданные поля: долгий ответ модели не затрёт, например, смену режима. */
export async function updateChat(db: D1Database, chatId: number, patch: Partial<Chat>): Promise<void> {
  const keys = Object.keys(patch) as (keyof Chat)[];
  const columns = keys.map((key) => COLUMNS[key]);
  const values = keys.map((key) => {
    const value = patch[key];
    return value !== null && typeof value === "object" ? JSON.stringify(value) : value;
  });

  await db
    .prepare(
      `INSERT INTO chats (chat_id, ${columns.join(", ")}) VALUES (?${", ?".repeat(columns.length)})
       ON CONFLICT (chat_id) DO UPDATE SET ${columns.map((c) => `${c} = excluded.${c}`).join(", ")}`,
    )
    .bind(chatId, ...values)
    .run();
}

/** Забирает незавершённую заявку. false — её уже забрали: повторная доставка не создаст вторую бронь. */
export async function takeBooking(db: D1Database, chatId: number): Promise<boolean> {
  const { meta } = await db
    .prepare("UPDATE chats SET booking = NULL WHERE chat_id = ? AND booking IS NOT NULL")
    .bind(chatId)
    .run();
  return meta.changes > 0;
}

export async function addBooking(db: D1Database, row: BookingRow): Promise<void> {
  await db
    .prepare(
      `INSERT INTO bookings (created, date, time, guests, name, phone, telegram, chat_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(row.created, row.date, row.time, row.guests, row.name, row.phone, row.telegram, row.chatId)
    .run();
}
