// Credential-expiry reminders: pure logic (no I/O) so it can be unit-tested without Google or email.
// A nurse gets at most one reminder per credential + expiry date + stage. Stages are the number of days
// before expiry: 60, 30, 14, 7 and 0 (expired). When a nurse first comes into view late (say 25 days out),
// only the most urgent stage already reached (30) is sent, never a burst of older ones. Renewing a credential
// changes the expiry date, which starts a fresh set of stages.
import { CREDENTIALS, toIso, validIsoDate } from "./credentials";

export const STAGES = [60, 30, 14, 7, 0] as const;
export type Stage = (typeof STAGES)[number];

export const REMINDER_LOG_TAB = "Reminder_Log";
// Reminder_Log columns (header row 3): ReminderID, NurseID, Credential, Expiry, Stage, Recipient, Sent_On

export type Reminder = {
  nurseId: string;
  name: string;
  email: string;
  credential: string; // CredKey
  label: string;
  expiry: string; // ISO
  days: number; // negative = already expired
  stage: Stage;
};

export type DigestItem = { nurseId: string; name: string; status: string; label: string; expiry: string; days: number };

const MS_DAY = 86_400_000;
const utcDay = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};

// Today's date in Eastern time as ISO (the business operates in ET).
export function todayEt(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function stageFor(days: number): Stage | null {
  if (days <= 0) return 0;
  // Smallest threshold that has been reached.
  for (const s of [7, 14, 30, 60] as const) if (days <= s) return s;
  return null;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function nurseEmail(n: Record<string, string>): string {
  const preferred = ["Email", ...Object.keys(n).filter((k) => /email/i.test(k) && k !== "Email")];
  for (const k of preferred) {
    const v = (n[k] ?? "").trim();
    if (EMAIL.test(v)) return v;
  }
  return "";
}

const nurseId = (n: Record<string, string>) => n.NurseID || n.Nurse_ID || "";
const nurseName = (n: Record<string, string>) => [n["First Name"], n["Last Name"]].filter(Boolean).join(" ") || nurseId(n);
const statusOf = (n: Record<string, string>) => (n.Status ?? "").trim().toLowerCase();

// Only nurses in the registry get reminders: Active and Paused. Pending are still onboarding (the verify step
// already checks expiry); Inactive have left.
const REMINDED = new Set(["active", "paused"]);

export type LogRow = Record<string, string>;
const logKey = (nid: string, cred: string, expiry: string, stage: number | string) => `${nid}|${cred}|${expiry}|${stage}`;

export function dueReminders(nurses: Record<string, string>[], log: LogRow[], today: string): Reminder[] {
  const sent = new Set(log.map((r) => logKey(r.NurseID ?? "", r.Credential ?? "", toIso(r.Expiry ?? ""), (r.Stage ?? "").trim())));
  const t = utcDay(today);
  const out: Reminder[] = [];
  for (const n of nurses) {
    if (!REMINDED.has(statusOf(n))) continue;
    const email = nurseEmail(n);
    const id = nurseId(n);
    if (!email || !id) continue;
    for (const def of CREDENTIALS) {
      if (!def.expiryHeader) continue;
      const expiry = toIso(n[def.expiryHeader] ?? "");
      if (!validIsoDate(expiry)) continue;
      const days = Math.round((utcDay(expiry) - t) / MS_DAY);
      const stage = stageFor(days);
      if (stage === null) continue;
      if (sent.has(logKey(id, def.key, expiry, stage))) continue;
      out.push({ nurseId: id, name: nurseName(n), email, credential: def.key, label: def.label, expiry, days, stage });
    }
  }
  return out;
}

// Everything an admin should know today: expired or expiring within 60 days, Active/Paused nurses.
export function digestItems(nurses: Record<string, string>[], today: string): DigestItem[] {
  const t = utcDay(today);
  const out: DigestItem[] = [];
  for (const n of nurses) {
    if (!REMINDED.has(statusOf(n))) continue;
    for (const def of CREDENTIALS) {
      if (!def.expiryHeader) continue;
      const expiry = toIso(n[def.expiryHeader] ?? "");
      if (!validIsoDate(expiry)) continue;
      const days = Math.round((utcDay(expiry) - t) / MS_DAY);
      if (days > 60) continue;
      out.push({ nurseId: nurseId(n), name: nurseName(n), status: n.Status ?? "", label: def.label, expiry, days });
    }
  }
  return out.sort((a, b) => a.days - b.days || a.name.localeCompare(b.name));
}

const fmt = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
};

export type Email = { to: string[]; subject: string; text: string };

export function nurseEmailFor(r: Reminder, appUrl: string): Email {
  const first = r.name.split(" ")[0] || "there";
  const link = `${appUrl}/nurse/credentials`;
  const when =
    r.stage === 0 ? `expired on ${fmt(r.expiry)}`
    : r.days === 1 ? `expires tomorrow (${fmt(r.expiry)})`
    : `expires on ${fmt(r.expiry)} (${r.days} days from now)`;
  const subject =
    r.stage === 0 ? `Your ${r.label} has expired — please update your registry profile`
    : `Your ${r.label} ${r.days <= 7 ? "expires soon" : "is expiring"} — please update your registry profile`;
  const text = [
    `Hi ${first},`,
    ``,
    `Our records show your ${r.label} ${when}.`,
    r.stage === 0
      ? `Until it is renewed and re-verified, you will not appear in new matches for families.`
      : `Once you have renewed it, please enter the new expiry date so we can verify it and keep you in the registry.`,
    ``,
    `Update it here: ${link}`,
    ``,
    `Thank you,`,
    `Wave Care Concierge`,
  ].join("\n");
  return { to: [r.email], subject, text };
}

export function digestEmailFor(items: DigestItem[], sentToday: Reminder[], today: string, appUrl: string, to: string[]): Email {
  const expired = items.filter((i) => i.days <= 0);
  const soon = items.filter((i) => i.days > 0);
  const line = (i: DigestItem) =>
    `  - ${i.name} (${i.nurseId}, ${i.status}): ${i.label} — ${i.days <= 0 ? `EXPIRED ${fmt(i.expiry)}` : `${fmt(i.expiry)} (${i.days} days)`}`;
  const parts = [`Credential expiry summary for ${fmt(today)}`, ``];
  if (expired.length) parts.push(`Expired (${expired.length}):`, ...expired.map(line), ``);
  if (soon.length) parts.push(`Expiring within 60 days (${soon.length}):`, ...soon.map(line), ``);
  parts.push(`Reminders sent to nurses today: ${sentToday.length}`);
  for (const r of sentToday) parts.push(`  - ${r.name}: ${r.label} (${r.stage === 0 ? "expired" : `${r.stage}-day notice`})`);
  parts.push(``, `Review: ${appUrl}/admin`);
  const subject = `Credential expiry summary: ${expired.length} expired, ${soon.length} expiring soon`;
  return { to, subject, text: parts.join("\n") };
}

export function nextReminderId(existing: string[]): string {
  let max = 0;
  for (const id of existing) {
    const m = /(\d+)$/.exec((id ?? "").trim());
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `RM-${String(max + 1).padStart(4, "0")}`;
}
