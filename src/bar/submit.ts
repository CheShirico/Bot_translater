// Отправка принятой заявки: администратору в Telegram, в Google Таблицу и в D1.
import type { Api } from "grammy";
import type { User } from "grammy/types";
import { addBooking } from "../store";
import { adminMessage } from "./booking.js";
import { almatyNow } from "./schedule.js";

export type BarSettings = {
  adminChatIds: string[];
  sheetUrl?: string;
  sheetSecret?: string;
};

export type Booking = {
  dateISO: string;
  dateLabel: string;
  time: string;
  guests: number;
  name: string;
  phone: string;
  comment: string;
};

function createdLabel(): string {
  const n = almatyNow();
  const pad = (x: number) => String(x).padStart(2, "0");
  return `${pad(n.day)}.${pad(n.month)}.${n.year} ${pad(Math.floor(n.minutes / 60))}:${pad(n.minutes % 60)}`;
}

async function notifyAdmins(api: Api, ids: string[], text: string): Promise<void> {
  const results = await Promise.allSettled(ids.map((id) => api.sendMessage(id, text)));
  const failed = results.filter((r) => r.status === "rejected");
  failed.forEach((r) => console.error("Не удалось уведомить администратора:", r.reason.message));
  if (failed.length === results.length) throw new Error("ни один администратор не получил заявку");
}

async function appendToSheet(settings: BarSettings, row: object): Promise<void> {
  const response = await fetch(settings.sheetUrl!, {
    method: "POST",
    // text/plain — так запрос принимает Apps Script
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ secret: settings.sheetSecret ?? "", row }),
    redirect: "follow",
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
  if (!response.ok || !body?.ok) {
    throw new Error(`Google Таблица: HTTP ${response.status} ${body?.error ?? ""}`.trim());
  }
}

/**
 * Заявка пишется в D1 всегда. Принятой она считается, если дошла администратору (Telegram или таблица);
 * если эти каналы не настроены, достаточно записи в базе.
 */
export async function submitBooking(
  api: Api,
  db: D1Database,
  settings: BarSettings,
  booking: Booking,
  from: User | undefined,
): Promise<boolean> {
  const created = createdLabel();
  const telegram = from?.username
    ? `@${from.username}`
    : [from?.first_name, from?.last_name].filter(Boolean).join(" ");

  const jobs: [string, Promise<void>][] = [];
  if (settings.adminChatIds.length > 0) {
    jobs.push(["Telegram", notifyAdmins(api, settings.adminChatIds, adminMessage(booking, from, created))]);
  }
  if (settings.sheetUrl) {
    const { dateISO: date, time, guests, name, phone, comment } = booking;
    const row = { created, date, time, guests, name, phone, comment, telegram, chatId: from?.id ?? "" };
    jobs.push(["Таблица", appendToSheet(settings, row)]);
  }

  const saved = addBooking(db, {
    created,
    date: booking.dateISO,
    time: booking.time,
    guests: booking.guests,
    name: booking.name,
    phone: booking.phone,
    telegram,
    chatId: from?.id ?? null,
  }).then(
    () => true,
    (error) => {
      console.error("Заявка не записана в базу:", error.message);
      return false;
    },
  );

  const results = await Promise.allSettled(jobs.map(([, job]) => job));
  results.forEach((result, i) => {
    if (result.status === "rejected") {
      console.error(`Заявка: канал «${jobs[i]![0]}» не сработал: ${result.reason.message}`);
    }
  });

  const inDatabase = await saved;
  return jobs.length > 0 ? results.some((r) => r.status === "fulfilled") : inDatabase;
}
