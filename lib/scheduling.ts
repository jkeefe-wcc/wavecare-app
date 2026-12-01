// Scheduling view logic: what coverage a client's engagement needs, which nurses are booked to cover it,
// and where the two don't line up. Pure functions (no sheet access) so they can be tested with fakes.
//
// Framing (CLAUDE.md rules): this is a coordination record. Nurses are independent businesses who confirm
// the shifts they cover; the app never "assigns" or dispatches. Wording here: "booked", "covering", "gap".
//
// Times are wall-clock Eastern as typed in the sheet ("2027-01-10 07:00"). They are compared as plain
// numbers (read as if UTC), so no time-zone or DST maths is involved.

import {
  DAYS, dayLabel, parseDay, resolveHalf, weekdayOf, type Half, type OverrideRow,
} from "./availability";
import { normalizeStatus } from "./status";

export const MIN = 60_000;
export const DAY_MS = 86_400_000;

// ---------- parsing ----------

// "2027-01-10 07:00", "2027-01-10T07:00", "1/10/2027 7:00 PM" -> wall-clock ms; null if unreadable.
export function parseWall(s?: string): number | null {
  const t = (s ?? "").trim();
  if (!t) return null;
  let y: number, mo: number, d: number, rest: string;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T]+(.*))?$/.exec(t);
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; rest = m[4] ?? ""; }
  else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ ,]+(.*))?$/.exec(t))) { y = +m[3]; mo = +m[1]; d = +m[2]; rest = m[4] ?? ""; }
  else return null;
  const day = Date.UTC(y, mo - 1, d);
  const chk = new Date(day);
  if (chk.getUTCFullYear() !== y || chk.getUTCMonth() !== mo - 1 || chk.getUTCDate() !== d) return null;
  const clock = rest.trim() ? parseClock(rest) : 0;
  return clock === null ? null : day + clock * MIN;
}

// "07:00", "7am", "7:30 PM", "19" -> minutes after midnight (0..1440); null if unreadable.
export function parseClock(s?: string): number | null {
  const m = /^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*([ap]\.?m\.?)?$/i.exec((s ?? "").trim());
  if (!m) return null;
  let h = +m[1];
  const mi = m[2] ? +m[2] : 0;
  const ap = m[3]?.[0]?.toLowerCase();
  if (mi > 59) return null;
  if (ap) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (ap === "p" ? 12 : 0);
  } else if (h > 24 || (h === 24 && mi > 0)) return null;
  return h * 60 + mi;
}

// "Mon,Wed,Fri", "Mon-Fri", "Weekdays", "Weekends", "Daily"/"Every day" -> set of Mon..Sun; null if nothing readable.
export function parseDays(s?: string): Set<string> | null {
  const t = (s ?? "").trim().toLowerCase().replace(/\s*[-–]\s*/g, "-").replace(/\s+to\s+/g, "-");
  if (!t) return null;
  if (/^(daily|every ?day|all|7)/.test(t)) return new Set(DAYS);
  if (t.startsWith("weekday")) return new Set(DAYS.slice(0, 5));
  if (t.startsWith("weekend")) return new Set(DAYS.slice(5));
  const idx = (w: string) => DAYS.findIndex((d) => d.toLowerCase() === w.slice(0, 3));
  const out = new Set<string>();
  for (const part of t.split(/[,;/&]+|\s+and\s+|\s+/).filter(Boolean)) {
    const r = /^([a-z]+)-([a-z]+)$/.exec(part);
    if (r) {
      const a = idx(r[1]), b = idx(r[2]);
      if (a < 0 || b < 0) continue;
      for (let i = a; ; i = (i + 1) % 7) { out.add(DAYS[i]); if (i === b) break; }
    } else if (idx(part) >= 0) out.add(DAYS[idx(part)]);
  }
  return out.size ? out : null;
}

// ---------- rows -> typed records ----------

export type Shift = {
  id: string; engagementId: string; nurseId: string; clientId: string;
  start: number; end: number; type: string; notes: string;
};
export type Need = {
  id: string; engagementId: string; fromDay: number; toDay: number;
  weekdays: Set<string>; startMin: number; endMin: number; notes: string;
};
export type Unreadable = { tab: string; id: string; problem: string };

type Row = Record<string, string>;

export function readShift(r: Row): Shift | Unreadable {
  const id = r.ShiftID || r.Shift_ID || "";
  const start = parseWall(r["Scheduled Start"]);
  const end = parseWall(r["Scheduled End"]);
  if (start === null || end === null) return { tab: "Shifts", id, problem: "Scheduled Start/End can't be read" };
  if (end <= start) return { tab: "Shifts", id, problem: "Scheduled End is not after Scheduled Start" };
  return {
    id, engagementId: r.EngagementID || r.Engagement_ID || "", nurseId: r.NurseID || r.Nurse_ID || "",
    clientId: r["ClientID (lookup)"] || r["PatientID (lookup)"] || "", start, end,
    type: r["Shift Type"] || "", notes: r.Notes || "",
  };
}

// Care_Needs tab: NeedID, EngagementID, Date_From, Date_To, Days, Start_Time, End_Time, Notes.
// Days + times repeat between the two dates; End_Time at or before Start_Time means "into the next morning".
export function readNeed(r: Row): Need | Unreadable {
  const id = r.NeedID || r.Need_ID || "";
  const fromDay = parseDay(r.Date_From);
  const toDay = parseDay(r.Date_To) ?? fromDay;
  const weekdays = parseDays(r.Days);
  const startMin = parseClock(r.Start_Time);
  const endMin = parseClock(r.End_Time);
  if (fromDay === null || toDay === null) return { tab: "Care_Needs", id, problem: "Date_From/Date_To can't be read" };
  if (toDay < fromDay) return { tab: "Care_Needs", id, problem: "Date_To is before Date_From" };
  if (!weekdays) return { tab: "Care_Needs", id, problem: "Days can't be read (use e.g. Mon,Wed,Fri or Daily)" };
  if (startMin === null || endMin === null) return { tab: "Care_Needs", id, problem: "Start_Time/End_Time can't be read" };
  return { id, engagementId: r.EngagementID || "", fromDay, toDay, weekdays, startMin, endMin, notes: r.Notes || "" };
}

const isUnreadable = (x: unknown): x is Unreadable => typeof x === "object" && x !== null && "problem" in x;

// ---------- need windows and coverage ----------

export type Window = { needId: string; engagementId: string; day: number; start: number; end: number };
export type Gap = { start: number; end: number };
export type WindowCoverage = Window & {
  coveredMin: number; totalMin: number; gaps: Gap[]; nurseIds: string[]; state: "Covered" | "Partly" | "Open";
};

export function expandNeed(n: Need, fromDay: number, toDay: number): Window[] {
  const out: Window[] = [];
  for (let d = Math.max(n.fromDay, fromDay); d <= Math.min(n.toDay, toDay); d++) {
    if (!n.weekdays.has(weekdayOf(d))) continue;
    const start = d * DAY_MS + n.startMin * MIN;
    let end = d * DAY_MS + n.endMin * MIN;
    if (n.endMin <= n.startMin) end += DAY_MS;
    out.push({ needId: n.id, engagementId: n.engagementId, day: d, start, end });
  }
  return out;
}

function union(ivs: Gap[]): Gap[] {
  const s = [...ivs].sort((a, b) => a.start - b.start);
  const out: Gap[] = [];
  for (const i of s) {
    const last = out.at(-1);
    if (last && i.start <= last.end) last.end = Math.max(last.end, i.end);
    else out.push({ ...i });
  }
  return out;
}

export function coverWindow(w: Window, shifts: Shift[]): WindowCoverage {
  const mine = shifts.filter((s) => s.engagementId === w.engagementId && s.nurseId && s.end > w.start && s.start < w.end);
  const clipped = union(mine.map((s) => ({ start: Math.max(s.start, w.start), end: Math.min(s.end, w.end) })));
  const gaps: Gap[] = [];
  let cursor = w.start;
  for (const c of clipped) {
    if (c.start > cursor) gaps.push({ start: cursor, end: c.start });
    cursor = Math.max(cursor, c.end);
  }
  if (cursor < w.end) gaps.push({ start: cursor, end: w.end });
  const totalMin = (w.end - w.start) / MIN;
  const coveredMin = totalMin - gaps.reduce((a, g) => a + (g.end - g.start) / MIN, 0);
  return {
    ...w, coveredMin, totalMin, gaps,
    nurseIds: [...new Set(mine.map((s) => s.nurseId))],
    state: gaps.length === 0 ? "Covered" : coveredMin === 0 ? "Open" : "Partly",
  };
}

// ---------- conflicts ----------

export type ConflictKind = "double-booked" | "unavailable" | "credential" | "status" | "gap" | "overlap" | "data";
export type Severity = "high" | "medium" | "info";
export type Conflict = {
  kind: ConflictKind; severity: Severity; engagementId: string; nurseId: string;
  shiftIds: string[]; start: number; end: number; message: string;
};

export const fmtWall = (ms: number) => {
  const d = new Date(ms);
  const hh = d.getUTCHours(), mm = d.getUTCMinutes();
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${dayLabel(Math.floor(ms / DAY_MS))} ${h12}${mm ? `:${String(mm).padStart(2, "0")}` : ""}${hh < 12 ? "am" : "pm"}`;
};
const fmtRange = (a: number, b: number) => `${fmtWall(a)} to ${fmtWall(b)}`;
const overlap = (a: Gap, b: Gap) => a.start < b.end && b.start < a.end;

// Day half = 7am-7pm, Night half = 7pm-7am (matches availability.ts halves). Night belongs to the evening's date.
function halfInterval(day: number, half: Half): Gap {
  return half === "Day"
    ? { start: day * DAY_MS + 7 * 60 * MIN, end: day * DAY_MS + 19 * 60 * MIN }
    : { start: day * DAY_MS + 19 * 60 * MIN, end: (day + 1) * DAY_MS + 7 * 60 * MIN };
}

export type ScheduleInput = {
  shifts: Row[]; needs: Row[]; nurses: Row[]; availability: Row[]; engagements: Row[];
  fromDay: number; toDay: number; todayDay: number;
};
export type ScheduleResult = {
  shifts: Shift[]; windows: WindowCoverage[]; conflicts: Conflict[]; unreadable: Unreadable[];
  flaggedShiftIds: Set<string>;
};

const nurseIdOf = (n: Row) => n.NurseID || n.Nurse_ID || "";
const nurseName = (n: Row | undefined, id: string) =>
  (n && [n["First Name"], n["Last Name"]].filter(Boolean).join(" ")) || id || "(no nurse)";

export function buildSchedule(inp: ScheduleInput): ScheduleResult {
  const rangeStart = inp.fromDay * DAY_MS;
  const rangeEnd = (inp.toDay + 1) * DAY_MS;
  const unreadable: Unreadable[] = [];

  const allShifts: Shift[] = [];
  for (const r of inp.shifts) {
    if (!Object.values(r).some(Boolean)) continue;
    const s = readShift(r);
    if (isUnreadable(s)) unreadable.push(s); else allShifts.push(s);
  }
  const needs: Need[] = [];
  for (const r of inp.needs) {
    if (!Object.values(r).some(Boolean)) continue;
    const n = readNeed(r);
    if (isUnreadable(n)) unreadable.push(n); else needs.push(n);
  }

  const shifts = allShifts.filter((s) => s.end > rangeStart && s.start < rangeEnd).sort((a, b) => a.start - b.start);
  const nurseById = new Map(inp.nurses.map((n) => [nurseIdOf(n), n]));
  const engIds = new Set(inp.engagements.map((e) => e.EngagementID));
  const overridesOf = (id: string) => inp.availability.filter((a) => (a.NurseID || a.Nurse_ID) === id) as unknown as OverrideRow[];

  const conflicts: Conflict[] = [];
  const add = (c: Conflict) => conflicts.push(c);

  for (const s of shifts) {
    const base = { engagementId: s.engagementId, nurseId: s.nurseId, shiftIds: [s.id], start: s.start, end: s.end };
    if (s.engagementId && engIds.size && !engIds.has(s.engagementId))
      add({ ...base, kind: "data", severity: "medium", message: `${s.id} refers to ${s.engagementId}, which isn't on the Engagements tab.` });
    if (!s.nurseId) {
      add({ ...base, kind: "gap", severity: "medium", message: `${s.id} (${fmtRange(s.start, s.end)}) has no nurse named yet.` });
      continue;
    }
    const nurse = nurseById.get(s.nurseId);
    const who = nurseName(nurse, s.nurseId);
    if (!nurse) {
      add({ ...base, kind: "data", severity: "medium", message: `${s.id}: ${s.nurseId} isn't on the Nurses tab.` });
      continue;
    }

    const st = normalizeStatus(nurse.Status);
    if (st !== "Active")
      add({ ...base, kind: "status", severity: st === "Inactive" ? "high" : "medium", message: `${who} is ${st}, and is booked ${fmtRange(s.start, s.end)}.` });

    for (const [header, value] of Object.entries(nurse)) {
      if (!/expiry$/i.test(header) || !value) continue;
      const exp = parseDay(value);
      if (exp !== null && exp < Math.floor(s.start / DAY_MS))
        add({ ...base, kind: "credential", severity: "high", message: `${who}'s ${header.replace(/\s*expiry$/i, "")} expires ${value}, before the shift on ${fmtWall(s.start)}.` });
    }

    // Availability: check each day-half the shift touches against the nurse's three availability layers.
    const mine = overridesOf(s.nurseId);
    const problems: { text: string; blackout: boolean }[] = [];
    for (let d = Math.floor(s.start / DAY_MS) - 1; d <= Math.floor((s.end - 1) / DAY_MS); d++) {
      for (const half of ["Day", "Night"] as Half[]) {
        if (!overlap(s, halfInterval(d, half))) continue;
        const r = resolveHalf(nurse, mine, d, half);
        if (!r.available) problems.push({ text: `${dayLabel(d)} ${half.toLowerCase()} (${r.reason})`, blackout: r.reason.startsWith("Blackout") });
      }
    }
    if (problems.length)
      add({
        ...base, kind: "unavailable", severity: problems.some((p) => p.blackout) ? "high" : "medium",
        message: `${who} isn't marked open for ${problems.slice(0, 3).map((p) => p.text).join("; ")}${problems.length > 3 ? ` +${problems.length - 3} more` : ""}.`,
      });
  }

  // Same nurse booked twice at once, and two nurses overlapping on one engagement.
  for (let i = 0; i < shifts.length; i++) {
    for (let j = i + 1; j < shifts.length; j++) {
      const a = shifts[i], b = shifts[j];
      if (b.start >= a.end) continue; // sorted by start: nothing later can overlap a
      if (!overlap(a, b)) continue;
      const o = { start: Math.max(a.start, b.start), end: Math.min(a.end, b.end) };
      if (a.nurseId && a.nurseId === b.nurseId) {
        const who = nurseName(nurseById.get(a.nurseId), a.nurseId);
        add({ kind: "double-booked", severity: "high", engagementId: a.engagementId === b.engagementId ? a.engagementId : `${a.engagementId} / ${b.engagementId}`, nurseId: a.nurseId, shiftIds: [a.id, b.id], ...o, message: `${who} is booked twice at once: ${a.id} and ${b.id} overlap ${fmtRange(o.start, o.end)}.` });
      } else if (a.engagementId === b.engagementId && a.nurseId && b.nurseId) {
        add({ kind: "overlap", severity: "info", engagementId: a.engagementId, nurseId: "", shiftIds: [a.id, b.id], ...o, message: `Two nurses overlap on ${a.engagementId}: ${a.id} and ${b.id}, ${fmtRange(o.start, o.end)} (fine for a handover).` });
      }
    }
  }

  // Needs vs booked cover.
  const windows = needs.flatMap((n) => expandNeed(n, inp.fromDay, inp.toDay))
    .map((w) => coverWindow(w, allShifts))
    .sort((a, b) => a.start - b.start);
  for (const w of windows) {
    if (w.state === "Covered") continue;
    const soon = w.day >= inp.todayDay && w.day - inp.todayDay <= 2;
    const past = w.day < inp.todayDay;
    for (const g of w.gaps) {
      add({
        kind: "gap", severity: past ? "info" : soon ? "high" : "medium", engagementId: w.engagementId, nurseId: "", shiftIds: [],
        start: g.start, end: g.end,
        message: `${w.engagementId} needs cover ${fmtRange(g.start, g.end)} and no nurse is booked${past ? " (past)" : soon ? " (within 3 days)" : ""}.`,
      });
    }
  }

  const rank: Record<Severity, number> = { high: 0, medium: 1, info: 2 };
  conflicts.sort((a, b) => rank[a.severity] - rank[b.severity] || a.start - b.start);
  const flaggedShiftIds = new Set(conflicts.filter((c) => c.severity !== "info").flatMap((c) => c.shiftIds));
  return { shifts, windows, conflicts, unreadable, flaggedShiftIds };
}

// A [start,end) span as minute offsets within one day (for drawing a 24h bar); null if it doesn't touch the day.
export function minutesWithinDay(day: number, start: number, end: number): { from: number; to: number } | null {
  const a = Math.max(start, day * DAY_MS), b = Math.min(end, (day + 1) * DAY_MS);
  return b > a ? { from: (a - day * DAY_MS) / MIN, to: (b - day * DAY_MS) / MIN } : null;
}
