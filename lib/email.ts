// Email sending via Resend's HTTP API. Needs RESEND_API_KEY and EMAIL_FROM
// (e.g. "Wave Care Concierge <notify@notify.wavecareconcierge.com>"; the sending domain must be verified in Resend).
import type { Email } from "./reminders";

export async function sendEmail(e: Email): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) throw new Error("RESEND_API_KEY / EMAIL_FROM are not set");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: e.to, subject: e.subject, text: e.text }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
}
