// All "today" logic uses Eastern Time (the business's time), not the server's clock (Vercel runs in UTC).
const DAY = 24 * 60 * 60 * 1000;

// "2026-11-30" for the current date in America/New_York.
export function todayEtIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

// Midnight UTC of today's Eastern date, in ms. Comparable with Date.parse("YYYY-MM-DD").
export function todayEtMs(now: Date = new Date()): number {
  return Date.parse(todayEtIso(now));
}

// A sheet date (ISO "2027-01-15" or a locale string like "1/15/2027") as midnight-UTC ms of that calendar day; null if invalid.
export function dateOnlyMs(value: string): number | null {
  const s = (value ?? "").trim();
  if (!s) return null;
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  if (iso) {
    const t = Date.parse(iso[1]);
    return Number.isNaN(t) ? null : t;
  }
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}

export function daysFromTodayEt(value: string, now: Date = new Date()): number | null {
  const t = dateOnlyMs(value);
  return t === null ? null : Math.round((t - todayEtMs(now)) / DAY);
}
