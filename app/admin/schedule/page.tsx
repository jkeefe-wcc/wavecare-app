import { Suspense } from "react";
import { connection } from "next/server";
import { requireRolePage } from "@/lib/guard";
import { TABS, getRows, getTableSafe, nurseIdOf, nurseNameOf } from "@/lib/sheets";
import { parseDay, dayLabel, weekdayOf } from "@/lib/availability";
import { todayEtIso } from "@/lib/time";
import {
  buildSchedule, minutesWithinDay, fmtWall, type Conflict, type Severity,
} from "@/lib/scheduling";

type SP = Promise<{ from?: string; to?: string; engagement?: string }>;
const MAX_DAYS = 31;
const NEEDS_TAB = "Care_Needs";

const TONE: Record<Severity, { box: string; dot: string; label: string }> = {
  high: { box: "border-red-200 bg-red-50 text-red-900", dot: "bg-red-500", label: "Needs action" },
  medium: { box: "border-amber-200 bg-amber-50 text-amber-900", dot: "bg-amber-500", label: "Check" },
  info: { box: "border-slate-200 bg-slate-50 text-slate-700", dot: "bg-slate-400", label: "For information" },
};
const KIND_LABEL: Record<Conflict["kind"], string> = {
  "double-booked": "Double-booked", unavailable: "Availability", credential: "Credential", status: "Nurse status",
  gap: "Uncovered", overlap: "Overlap", data: "Data",
};

const pct = (min: number) => `${(min / 1440) * 100}%`;

async function ScheduleView({ searchParams }: { searchParams: SP }) {
  await connection();
  await requireRolePage("admin");
  const sp = await searchParams;

  const today = parseDay(todayEtIso())!;
  const fromDay = parseDay(sp.from ?? "") ?? today;
  const toDayRaw = parseDay(sp.to ?? "") ?? fromDay + 13;
  const toDay = Math.min(Math.max(toDayRaw, fromDay), fromDay + MAX_DAYS - 1);
  const capped = toDayRaw > toDay && toDayRaw - fromDay + 1 > MAX_DAYS;

  const [shifts, nurses, availability, engagements, needsTab] = await Promise.all([
    getRows(TABS.SHIFTS), getRows(TABS.NURSES), getRows(TABS.NURSE_AVAILABILITY), getRows(TABS.ENGAGEMENTS),
    getTableSafe(NEEDS_TAB),
  ]);
  const needsMissing = "error" in needsTab;
  const needs = "error" in needsTab ? [] : needsTab.rows.map((r) => r.data);

  const res = buildSchedule({ shifts, needs, nurses, availability, engagements, fromDay, toDay, todayDay: today });

  const nameOf = new Map(nurses.map((n) => [nurseIdOf(n), nurseNameOf(n)]));
  const clientOf = (e: Record<string, string>) => e["Client Name (lookup)"] || e["Patient Name (lookup)"] || e.ClientID || "";
  const engLabel = new Map(engagements.map((e) => [e.EngagementID, `${e.EngagementID} · ${clientOf(e)}`]));

  // Engagements to draw: the chosen one, else Active ones plus any with shifts or needs in the period.
  const touched = new Set([...res.shifts.map((s) => s.engagementId), ...res.windows.map((w) => w.engagementId)]);
  const active = engagements.filter((e) => (e["Engagement Status"] || "").toLowerCase() === "active").map((e) => e.EngagementID);
  const chosen = sp.engagement && engLabel.has(sp.engagement) ? sp.engagement : "";
  const show = chosen ? [chosen] : [...new Set([...active, ...touched])].filter(Boolean).sort();

  const days: number[] = [];
  for (let d = fromDay; d <= toDay; d++) days.push(d);

  const attention = res.conflicts.filter((c) => c.severity !== "info");
  const info = res.conflicts.filter((c) => c.severity === "info");
  const high = attention.filter((c) => c.severity === "high").length;
  const input = "mt-1 rounded-md border border-slate-300 px-3 py-2 text-sm";

  const ConflictItem = ({ c }: { c: Conflict }) => (
    <li className={`rounded-md border px-3 py-2 text-sm ${TONE[c.severity].box}`}>
      <span className="mr-2 inline-flex items-center gap-1 font-medium">
        <span className={`inline-block h-2 w-2 rounded-full ${TONE[c.severity].dot}`} />
        {KIND_LABEL[c.kind]}
      </span>
      {c.message}
    </li>
  );

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold text-slate-900">Schedule</h1>
        <a href="/admin" className="text-sm text-slate-600 underline">Back to dashboard</a>
      </header>
      <p className="mt-2 max-w-3xl text-sm text-slate-600">
        Coverage each client needs, and which nurses are booked to cover it, so gaps and clashes are easy to see and act on.
        This is a coordination view of what nurses have confirmed; nurses run their own work.
      </p>

      <form method="get" className="mt-5 flex flex-wrap items-end gap-3">
        <label className="text-sm text-slate-700">From<br /><input type="date" name="from" defaultValue={dayLabel(fromDay)} className={input} /></label>
        <label className="text-sm text-slate-700">To<br /><input type="date" name="to" defaultValue={dayLabel(toDay)} className={input} /></label>
        <label className="text-sm text-slate-700">Engagement<br />
          <select name="engagement" defaultValue={chosen} className={input}>
            <option value="">All active</option>
            {engagements.map((e) => <option key={e.EngagementID} value={e.EngagementID}>{engLabel.get(e.EngagementID)}</option>)}
          </select>
        </label>
        <button className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700">Show</button>
      </form>
      {capped && <p className="mt-3 text-sm text-slate-500">Showing the first {MAX_DAYS} days.</p>}

      {needsMissing && (
        <p className="mt-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          The <b>{NEEDS_TAB}</b> tab isn&apos;t in the sheet yet, so only booked shifts are shown (no uncovered-hours check).
          Add the tab with title rows 1–2 and header row 3: NeedID, EngagementID, Date_From, Date_To, Days, Start_Time, End_Time, Notes.
        </p>
      )}
      {res.unreadable.length > 0 && (
        <p className="mt-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {res.unreadable.length} row(s) skipped:{" "}
          {res.unreadable.slice(0, 5).map((u) => `${u.tab} ${u.id || "(no ID)"}: ${u.problem}`).join("; ")}
          {res.unreadable.length > 5 ? ` +${res.unreadable.length - 5} more` : ""}
        </p>
      )}

      <section className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Needs action" value={high} tone={high ? "text-red-600" : ""} />
        <Stat label="To check" value={attention.length - high} tone={attention.length - high ? "text-amber-600" : ""} />
        <Stat label="Shifts in view" value={res.shifts.length} />
        <Stat label="Uncovered stretches" value={res.conflicts.filter((c) => c.kind === "gap" && c.severity !== "info").length} />
      </section>

      <h2 className="mt-8 text-lg font-medium text-slate-900">Needs attention ({attention.length})</h2>
      {attention.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500">Nothing to act on for this period.</p>
      ) : (
        <ul className="mt-2 space-y-2">{attention.map((c, i) => <ConflictItem key={i} c={c} />)}</ul>
      )}
      {info.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm text-slate-600">For information ({info.length})</summary>
          <ul className="mt-2 space-y-2">{info.map((c, i) => <ConflictItem key={i} c={c} />)}</ul>
        </details>
      )}

      <h2 className="mt-8 text-lg font-medium text-slate-900">Timeline</h2>
      <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-600">
        <Key cls="border border-dashed border-slate-400 bg-slate-100" text="Cover needed" />
        <Key cls="border border-sky-500 bg-sky-200" text="Nurse booked" />
        <Key cls="border border-red-500 bg-red-200" text="Booked, needs attention" />
        <Key cls="border border-amber-400 bg-amber-200" text="Needed, nobody booked" />
      </div>

      {show.length === 0 && <p className="mt-3 text-sm text-slate-500">No active engagements or shifts in this period.</p>}
      {show.map((eid) => (
        <section key={eid} className="mt-5 rounded-lg border border-slate-200 bg-white">
          <h3 className="border-b border-slate-100 px-3 py-2 text-sm font-medium text-slate-900">{engLabel.get(eid) ?? eid}</h3>
          <div className="px-3 py-2">
            <div className="ml-24 flex justify-between pb-1 text-[10px] text-slate-400">
              {["12a", "6a", "12p", "6p", "12a"].map((t, i) => <span key={i}>{t}</span>)}
            </div>
            {days.map((d) => {
              const dayNeeds = res.windows.filter((w) => w.engagementId === eid).map((w) => ({ w, seg: minutesWithinDay(d, w.start, w.end) })).filter((x) => x.seg);
              const gaps = res.windows.filter((w) => w.engagementId === eid).flatMap((w) => w.gaps.map((g) => ({ g, seg: minutesWithinDay(d, g.start, g.end), past: w.day < today }))).filter((x) => x.seg);
              const dayShifts = res.shifts.filter((s) => s.engagementId === eid).map((s) => ({ s, seg: minutesWithinDay(d, s.start, s.end) })).filter((x) => x.seg);
              const wd = weekdayOf(d);
              return (
                <div key={d} className="flex items-center gap-2 py-0.5">
                  <div className={`shrink-0 text-xs ${d === today ? "font-semibold text-slate-900" : "text-slate-500"}`} style={{ width: "5.5rem" }}>
                    {wd} {dayLabel(d).slice(5)}
                  </div>
                  <div className="relative h-7 flex-1 rounded bg-slate-50">
                    {[6, 12, 18].map((h) => <div key={h} className="absolute inset-y-0 border-l border-slate-200" style={{ left: pct(h * 60) }} />)}
                    {dayNeeds.map(({ w, seg }, i) => (
                      <div key={`n${i}`} title={`Cover needed ${fmtWall(w.start)} to ${fmtWall(w.end)}`}
                        className="absolute inset-y-0 rounded border border-dashed border-slate-400 bg-slate-100"
                        style={{ left: pct(seg!.from), width: pct(seg!.to - seg!.from) }} />
                    ))}
                    {gaps.map(({ g, seg, past }, i) => (
                      <div key={`g${i}`} title={`Nobody booked ${fmtWall(g.start)} to ${fmtWall(g.end)}`}
                        className={`absolute inset-y-0 rounded border ${past ? "border-slate-300 bg-slate-200" : "border-amber-400 bg-amber-200"}`}
                        style={{ left: pct(seg!.from), width: pct(seg!.to - seg!.from) }} />
                    ))}
                    {dayShifts.map(({ s, seg }, i) => {
                      const bad = res.flaggedShiftIds.has(s.id);
                      return (
                        <div key={`s${i}`} title={`${s.id}: ${nameOf.get(s.nurseId) ?? (s.nurseId || "no nurse")}, ${fmtWall(s.start)} to ${fmtWall(s.end)}`}
                          className={`absolute inset-y-1 overflow-hidden whitespace-nowrap rounded border px-1 text-[11px] leading-5 ${bad ? "border-red-500 bg-red-200 text-red-900" : "border-sky-500 bg-sky-200 text-sky-900"}`}
                          style={{ left: pct(seg!.from), width: pct(seg!.to - seg!.from) }}>
                          {nameOf.get(s.nurseId) ?? (s.nurseId || "No nurse")}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
      <p className="mt-6 text-xs text-slate-500">
        Shifts come from the Shifts tab (Scheduled Start/End, NurseID, EngagementID); cover needed comes from the {NEEDS_TAB} tab.
        Times are Eastern. Booked shifts are checked against each nurse&apos;s availability, status and credentials.
      </p>
    </main>
  );
}

function Stat({ label, value, tone = "" }: { label: string; value: number; tone?: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-2xl font-semibold ${tone || "text-slate-900"}`}>{value}</div>
    </div>
  );
}

function Key({ cls, text }: { cls: string; text: string }) {
  return <span className="inline-flex items-center gap-1"><span className={`inline-block h-3 w-5 rounded ${cls}`} />{text}</span>;
}

export default function SchedulePage({ searchParams }: { searchParams: SP }) {
  return <Suspense fallback={<p className="p-8 text-slate-500">Loading…</p>}><ScheduleView searchParams={searchParams} /></Suspense>;
}
