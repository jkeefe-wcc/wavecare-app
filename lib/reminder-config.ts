// Wires the reminder run to the real sheet and email sender, reading settings from environment variables.
//   REMINDERS_MODE      off (default) | dry-run | live
//   ADMIN_DIGEST_TO     comma-separated recipients of the daily admin summary (default: jkeefe@wavecareconcierge.com)
//   REMINDER_TEST_TO    optional; while set, ALL emails go only to this address and nothing is logged
//   APP_URL             base URL used in email links (default https://wavecare-app.vercel.app)
import { TABS, getRows, appendByHeaders } from "./sheets";
import { sendEmail } from "./email";
import { REMINDER_LOG_TAB } from "./reminders";
import { runReminders, parseMode, type Deps, type Config } from "./reminder-run";

export function reminderConfig(modeOverride?: "dry-run"): Config {
  const list = (process.env.ADMIN_DIGEST_TO ?? "jkeefe@wavecareconcierge.com").split(",").map((s) => s.trim()).filter(Boolean);
  const mode = parseMode(process.env.REMINDERS_MODE);
  return {
    mode: modeOverride ?? mode,
    appUrl: (process.env.APP_URL ?? "https://wavecare-app.vercel.app").replace(/\/$/, ""),
    digestTo: list,
    testTo: process.env.REMINDER_TEST_TO?.trim() || undefined,
  };
}

export const realDeps: Deps = {
  loadNurses: () => getRows(TABS.NURSES),
  loadLog: () => getRows(REMINDER_LOG_TAB).catch(() => null),
  send: sendEmail,
  appendLog: async (row) => { await appendByHeaders(REMINDER_LOG_TAB, row); },
};

export const runReal = (modeOverride?: "dry-run") => runReminders(reminderConfig(modeOverride), realDeps);
