import { NextResponse } from "next/server";
import { runReal } from "@/lib/reminder-config";

// Called daily by Vercel Cron (see vercel.json). Vercel sends "Authorization: Bearer <CRON_SECRET>".
// Does nothing unless REMINDERS_MODE is dry-run or live.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET not set" }, { status: 500 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const r = await runReal();
    // Counts and notes only; no names or emails in logs.
    console.log("reminders", JSON.stringify({ mode: r.mode, due: r.reminders.length, sent: r.sent, digestSent: r.digestSent, notes: r.notes }));
    return NextResponse.json({ mode: r.mode, due: r.reminders.length, sent: r.sent, digestSent: r.digestSent, notes: r.notes });
  } catch (err) {
    console.error("reminders failed", (err as Error).message);
    return NextResponse.json({ error: "Reminder run failed" }, { status: 500 });
  }
}
