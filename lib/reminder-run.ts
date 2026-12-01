// Orchestrates one daily reminder run. I/O is injected so the logic can be tested without Google or email.
import {
  dueReminders, digestItems, nurseEmailFor, digestEmailFor, nextReminderId, todayEt,
  type Email, type Reminder, type DigestItem, type LogRow,
} from "./reminders";

// off      = do nothing (default; safe)
// dry-run  = work out what would be sent, send nothing, write nothing (preview page / cron both safe)
// live     = send emails and record them in Reminder_Log
export type Mode = "off" | "dry-run" | "live";
export const parseMode = (v: string | undefined): Mode => (v === "live" || v === "dry-run" ? v : "off");

export type Deps = {
  loadNurses: () => Promise<Record<string, string>[]>;
  loadLog: () => Promise<LogRow[] | null>; // null = Reminder_Log tab missing/unreadable
  send: (e: Email) => Promise<void>;
  appendLog: (row: Record<string, string>) => Promise<void>;
};

export type Config = {
  mode: Mode;
  appUrl: string;
  digestTo: string[]; // admin summary recipients
  testTo?: string[]; // when set (non-empty), every email goes only to these addresses (subject tagged) and nothing is logged
  now?: Date;
};

export type Result = {
  mode: Mode;
  today: string;
  reminders: Reminder[];
  digest: DigestItem[];
  sent: number;
  digestSent: boolean;
  notes: string[];
};

export async function runReminders(cfg: Config, deps: Deps): Promise<Result> {
  const today = todayEt(cfg.now);
  const res: Result = { mode: cfg.mode, today, reminders: [], digest: [], sent: 0, digestSent: false, notes: [] };
  if (cfg.mode === "off") { res.notes.push("Reminders are off (REMINDERS_MODE not set)."); return res; }

  const [nurses, log] = await Promise.all([deps.loadNurses(), deps.loadLog()]);
  if (log === null) {
    res.notes.push("Reminder_Log tab not found.");
    if (cfg.mode === "live") { res.notes.push("Refusing to send without a log (would repeat emails). Create the tab first."); return res; }
  }
  res.reminders = dueReminders(nurses, log ?? [], today);
  res.digest = digestItems(nurses, today);
  if (cfg.mode === "dry-run") { res.notes.push("Dry run: nothing sent, nothing recorded."); return res; }

  const redirect = (e: Email, original: string[]): Email =>
    cfg.testTo?.length ? { ...e, to: cfg.testTo, subject: `[TEST for ${original.join(", ")}] ${e.subject}` } : e;
  if (cfg.testTo?.length) res.notes.push(`Test redirect on: every email goes to ${cfg.testTo.join(", ")}; nothing is recorded.`);

  const used = (log ?? []).map((r) => r.ReminderID ?? "");
  const sentOk: Reminder[] = [];
  for (const r of res.reminders) {
    const email = nurseEmailFor(r, cfg.appUrl);
    try {
      await deps.send(redirect(email, email.to));
    } catch (err) {
      res.notes.push(`Could not email ${r.name} (${r.label}): ${(err as Error).message}`);
      continue;
    }
    sentOk.push(r);
    res.sent++;
    if (!cfg.testTo?.length) {
      const id = nextReminderId(used);
      used.push(id);
      try {
        await deps.appendLog({
          ReminderID: id, NurseID: r.nurseId, Credential: r.credential, Expiry: r.expiry,
          Stage: String(r.stage), Recipient: r.email, Sent_On: today,
        });
      } catch (err) {
        res.notes.push(`Sent to ${r.name} but could not record it (${(err as Error).message}); may repeat tomorrow.`);
      }
    }
  }

  if (cfg.digestTo.length && (res.digest.length || sentOk.length)) {
    try {
      const d = digestEmailFor(res.digest, sentOk, today, cfg.appUrl, cfg.digestTo);
      await deps.send(redirect(d, d.to));
      res.digestSent = true;
    } catch (err) {
      res.notes.push(`Could not send the admin summary: ${(err as Error).message}`);
    }
  }
  return res;
}
