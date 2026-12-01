import { Suspense } from "react";
import { connection } from "next/server";
import { requireRolePage } from "@/lib/guard";
import { runReal, reminderConfig } from "@/lib/reminder-config";

async function RemindersView() {
  await connection();
  await requireRolePage("admin");
  // Always a dry run: this page never sends or records anything.
  const r = await runReal("dry-run");
  const cfg = reminderConfig();
  const mode = cfg.mode;

  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <header className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Credential reminders</h1>
          <p className="text-sm text-slate-500">Preview of what the daily run would email today. This page never sends anything.</p>
        </div>
        <a href="/admin" className="text-sm text-slate-600 underline">Back to admin</a>
      </header>

      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-700">
        <p>
          Daily run status:{" "}
          <span className={`rounded px-1.5 py-0.5 font-medium ${mode === "live" ? "bg-green-50 text-green-700" : "bg-amber-50 text-amber-700"}`}>
            {mode === "live" ? "LIVE" : mode === "dry-run" ? "Dry run (nothing sent)" : "Off"}
          </span>
        </p>
        <p className="mt-2">Admin summary goes to: {cfg.digestTo.join(", ") || "nobody"}{cfg.testTo ? ` — test redirect ON: all emails go only to ${cfg.testTo.join(", ")}` : ""}</p>
        {r.notes.filter((n) => !n.startsWith("Dry run")).map((n, i) => <p key={i} className="mt-1 text-amber-700">{n}</p>)}
      </section>

      <h2 className="mt-8 text-lg font-medium text-slate-900">Nurse reminders due today ({r.reminders.length})</h2>
      {r.reminders.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500">None. Everyone is either more than 60 days out or has already been reminded at their current stage.</p>
      ) : (
        <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white text-sm">
          {r.reminders.map((x, i) => (
            <li key={i} className="p-3">
              <span className="font-medium text-slate-900">{x.name}</span>
              <span className="text-slate-600"> — {x.label}: {x.days <= 0 ? "expired" : `${x.days} days left`} ({x.expiry}); {x.stage === 0 ? "expired notice" : `${x.stage}-day notice`} to {x.email}</span>
            </li>
          ))}
        </ul>
      )}

      <h2 className="mt-8 text-lg font-medium text-slate-900">Admin summary ({r.digest.length} items)</h2>
      {r.digest.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500">Nothing expired or expiring within 60 days for Active/Paused nurses.</p>
      ) : (
        <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white text-sm">
          {r.digest.map((x, i) => (
            <li key={i} className="flex gap-3 p-3">
              <span className={`h-fit shrink-0 rounded px-1.5 py-0.5 text-xs font-medium ${x.days <= 0 ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-700"}`}>
                {x.days <= 0 ? "Expired" : `${x.days}d`}
              </span>
              <span className="text-slate-700"><span className="font-medium text-slate-900">{x.name}</span> ({x.status}) — {x.label}, {x.expiry}</span>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

export default function RemindersPage() {
  return (
    <Suspense fallback={<p className="p-8 text-slate-500">Loading…</p>}>
      <RemindersView />
    </Suspense>
  );
}
