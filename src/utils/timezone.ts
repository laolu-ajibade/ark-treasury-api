import { TIMEZONE } from "../config/constants/index.js";

const MONTHS: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

export function parseWatOrIsoTimestamp(raw: string): Date | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Format 1: Bank A "29-Dec-2026 12:30 WAT"
  const bankAMatch =
    /^(\d{1,2})-([A-Za-z]{3})-(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(?:WAT)?$/i.exec(trimmed);
  if (bankAMatch) {
    const day = Number(bankAMatch[1]);
    const month = MONTHS[bankAMatch[2].toLowerCase()];
    const year = Number(bankAMatch[3]);
    const hour = Number(bankAMatch[4]);
    const minute = Number(bankAMatch[5]);
    const second = bankAMatch[6] ? Number(bankAMatch[6]) : 0;
    if (month !== undefined) {
      return new Date(Date.UTC(year, month, day, hour - TIMEZONE.WAT_OFFSET_HOURS, minute, second));
    }
  }

  // Format 2: Bank B "29/12/2026 01:35 PM WAT" or "29/12/2026 13:35 WAT"
  const bankBMatch =
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?\s*(?:WAT)?$/i.exec(
      trimmed,
    );
  if (bankBMatch) {
    const day = Number(bankBMatch[1]);
    const month = Number(bankBMatch[2]) - 1;
    const year = Number(bankBMatch[3]);
    let hour = Number(bankBMatch[4]);
    const minute = Number(bankBMatch[5]);
    const second = bankBMatch[6] ? Number(bankBMatch[6]) : 0;
    const meridiem = bankBMatch[7]?.toUpperCase();

    if (meridiem === "PM" && hour < 12) hour += 12;
    if (meridiem === "AM" && hour === 12) hour = 0;

    return new Date(Date.UTC(year, month, day, hour - TIMEZONE.WAT_OFFSET_HOURS, minute, second));
  }

  // Format 3: RFC 2822 / ISO string
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed;
  }

  return null;
}

export function formatUtcToWat(date: Date): string {
  const watMs = date.getTime() + TIMEZONE.WAT_OFFSET_MS;
  const watDate = new Date(watMs);
  const year = watDate.getUTCFullYear();
  const monthNames = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const month = monthNames[watDate.getUTCMonth()];
  const day = String(watDate.getUTCDate()).padStart(2, "0");
  const hours = String(watDate.getUTCHours()).padStart(2, "0");
  const minutes = String(watDate.getUTCMinutes()).padStart(2, "0");
  return `${day} ${month} ${year} ${hours}:${minutes} WAT`;
}
