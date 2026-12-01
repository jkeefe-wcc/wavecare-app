# CLAUDE.md — Wave Care Concierge (wavecare-app)

Project instructions for Claude Code working in this repo. Read this first in any new session.

## What this is

A custom Next.js app replacing AppSheet as the operations tool for Wave Care Concierge (WCC) — a concierge nursing registry/coordination business in Fairfield County, CT. It reads and writes the `WaveCare_Data_Scaffold_v1` Google Sheet directly via the Sheets API, using a service account (no per-user Google sign-in required for data access).

Business model context (for feature decisions, not enforced in code): two lanes — Lane 1 is registry/matching (WCC charges a finder fee), Lane 2 is concierge coordination (WCC charges a coordination fee). **Rule (1) is UNDER LEGAL REVIEW (see "Payment structure under review" below); (2) and (3) stand.** Three hard rules the app must never violate in its workflows: (1) the family pays the nurse directly, WCC never processes nurse payment; (2) WCC never schedules or directs a nurse's work — availability and scheduling tools are informational/coordination aids, not dispatch; (3) each nurse is an independent business entity, not a WCC employee — nothing in the UI or data model should imply employment (no "assign," "clock in," etc.).

## Architecture

- **Framework:** Next.js (App Router) + TypeScript + Tailwind, created with `create-next-app`.
- **Data layer:** `lib/sheets.ts` — a Google Sheets API client authenticated via `google-auth-library` JWT (service account), wrapping the `WaveCare_Data_Scaffold_v1` spreadsheet. No database; the Sheet is the system of record.
- **API routes:** `app/api/<resource>/route.ts` — thin wrappers that call the typed fetchers in `lib/sheets.ts`, add computed/virtual columns server-side, and return JSON. One route per DataScaffold tab.
- **Auth (live on Vercel, admin login verified):** Auth.js v5 (`auth.ts`) with Google sign-in. `lib/roles.ts` resolves a verified email to a role: admin = `ADMIN_EMAILS` env (default `jkeefe@wavecareconcierge.com` and `jbkeefe@gmail.com`); nurse = email in any `*email*` column on Nurses; family = email in any `*email*` column on Clients/Engagements. Unknown emails cannot sign in. Role + `nurseId` are cached in the JWT and re-resolved from the sheet at most every 5 minutes (Sheets API read quota is limited). `lib/guard.ts` has `requireRolePage` / `requireRoleApi`. All data API routes are admin-only; nurse screens use server actions with their own checks. `/` routes by role: admin → `/admin`, nurse → `/nurse/availability`, family → `/family` (placeholder).
- **Next.js 16 notes:** Cache Components is on — no `export const dynamic`; wrap request-time data (auth, searchParams) in `<Suspense>`. Fonts are system fonts (no Google Fonts fetch at build).
- **Deploy target:** Vercel.

## Security constraints (hard rule — do not relax)

Do NOT store credentials (Google Workspace or otherwise) in OneDrive or any other cloud-synced location. Credentials for programmatic access live only at:
- `C:\Users\jbkee\.env\` on the user's machine (service account JSON key), or
- a local project folder that is NOT inside OneDrive sync scope, or
- `.env.local` in this repo (already gitignored by default via `create-next-app`) — never commit it, never copy its contents into a doc that syncs to OneDrive/Drive.

Service account: `wavecare-drive-automation@wavecare-operations.iam.gserviceaccount.com`, GCP project `wavecare-operations`, key file `wavecare-sa.json`. The service account has Editor access on the DataScaffold sheet directly (shared with its email), not domain-wide delegation.

## Document & storage strategy

- **Code, this file, and app config** → this repo only (eventually pushed to GitHub + Vercel). Not Drive, not OneDrive.
- **Credentials** → `C:\Users\jbkee\.env\` only. Never Drive, never OneDrive, never committed.
- **Business documents** (business plan, specs shared with others, exports, onboarding packets) → Google Drive as canonical, with the connected OneDrive `WaveCare` folder as a convenient local mirror/working copy. The App Spec lives as a Claude Doc (see Key assets below).
- **Running project decisions/history** → Claude's project memory for the "Concierge Healthcare" project (not a flat file in this repo) — that's what persists across Claude sessions and surfaces in claude.ai too. This repo does not have its own MEMORY.md; see the project memory instead for session-to-session continuity.

## DataScaffold structure

Google Sheet `WaveCare_Data_Scaffold_v1`, ID `17UXMYibGNbYm_z30CZlSNTrMi-r8Ap3mq7FnmBwjw3s`.

Headers are human-readable with spaces (`Expiry Date`, `First Name`, `Engagement Status`) — code matches them exactly; use `nurseIdOf()` / `nurseNameOf()` in `lib/sheets.ts` rather than hardcoding. The API read range is `A3:AZ`, so keep tabs under 52 columns.

Layout convention (applies to every tab): two merged title rows (1–2), header row = **row 3**, data starts at **row 4**. `lib/sheets.ts` hardcodes `HEADER_ROW = 3` and `DATA_ROW = 4` — do not change without updating the Sheet layout too.

Tabs (7 core, plus `Credential_Verification` and `Reminder_Log` below, plus `README`):
1. **Nurses** — credential/profile data; ID column is `NurseID`; has `Avail_Mon` … `Avail_Sun` as the baseline recurring-availability layer, values `Yes` (any shift) / `Day` / `Night` / `No` (legacy `Unknown`/blank = No); credential expiries live in-row (`CT License Expiry`, `NY License Expiry`, `Malpractice Expiry`). Lane is on the Engagements tab, not here.
2. **Clients**
3. **Engagements**
4. **Shifts**
5. **Compliance Docs** — license/cert expirations; columns include `Document Type`, `Related ID`, `Expiry Date` (the sheet's own `Days to Expiry` is a formula; the app recomputes it).
6. **Concierge Services**
8. **Credential_Verification** and 9. **Reminder_Log** — app-written (see onboarding and reminders sections); both use the standard layout and styling (navy title row, cream note row, navy header row).
7. **Nurse_Availability** — the second/third availability layer: date-ranged overrides on top of the Nurses tab's recurring booleans. Columns: `AvailID`, `NurseID`, `Date_From`, `Date_To`, `Shift_Type`, `Type` (`Available` or `Blackout`), `Notes`. `Blackout_Dates` on the Nurses tab is deprecated in favor of this tab.

Three-layer nurse availability model (for anyone extending this): Layer 1 = recurring weekly pattern (Nurses tab booleans). Layer 2/3 = date-specific overrides, both explicit availability windows and blackouts (Nurse_Availability tab). `isBlackedOut()` and `availabilitySummary()` in `lib/sheets.ts` implement the merge logic.

## Writes (nurse availability — built)

`/nurse/availability` (N2): weekly pattern writes `Avail_Mon..Sun` (Yes/No) on the Nurses row; date overrides append/clear rows on Nurse_Availability. Server actions in `app/nurse/availability/actions.ts`: the nurse's `NurseID` always comes from the session (never the form); removals verify the row's `NurseID` matches; admins may edit any nurse via `?nurse=<NurseID>`. Writes use header-aware helpers in `lib/sheets.ts` (`updateByHeaders`, `appendByHeaders`, `clearRow`), which refuse to touch rows above the data start. Removal clears the row (leaves a blank row; reads skip blanks). Validation + notes sanitising (formula-injection guard) live in `lib/availability.ts`. Sheet dropdown values: Shift_Type = Day/Night/24h, Type = Available/Blackout, Avail_* = Yes/No/Unknown/Day/Night (validation on the sheet must include Day and Night).

### Matching rules (`lib/availability.ts`)
A shift is made of halves: Day, Night; 24h = both ("24hr" also accepted) (blank shift on an override = both). Per date and half: a Blackout covering it wins; else an Available override opens it; else the weekly pattern decides (Yes = both halves, Day/Night = that half, No/Unknown/blank = none). A range check requires every requested half on every date. `/admin/match` ("Find open nurses") uses `checkRange()` to list nurses open for the whole period vs partly open, flagging expired credentials. Framing: it builds a shortlist for an admin to present; the family chooses (never "assign").

## Scheduling view (built read-only, 2026-11-30)

`/admin/schedule` (admin only; `lib/scheduling.ts` is the pure logic): per engagement, a day-by-day 24h timeline of **cover needed** (dashed), **nurses booked** (blue, red if flagged) and **uncovered stretches** (amber), plus a "Needs attention" list. Coordination record only: wording is "booked/covering/gap", never "assign"/"dispatch" (rules (2)/(3) stand until counsel's memo).
Inputs: `Shifts` tab (`ShiftID`, `EngagementID`, `NurseID`, `Scheduled Start`, `Scheduled End`; wall-clock Eastern, a blank NurseID = "no nurse named yet") and a **new `Care_Needs` tab (created on staging 2026-11-30 with two sample rows for E-001; NOT yet on production, where the page shows a banner)** (title rows 1-2, header row 3): `NeedID, EngagementID, Date_From, Date_To, Days, Start_Time, End_Time, Notes`. `Days` = `Mon,Wed,Fri` / `Mon-Fri` / `Weekdays` / `Daily`; End_Time at or before Start_Time = into the next morning. Without the tab the page still works (shifts + conflicts only, banner explains).
Conflicts flagged: nurse double-booked (high), booked in a Blackout (high) or outside weekly pattern/overrides (medium) via `resolveHalf`, credential expired before the shift (high), nurse not Active (Inactive high), shift with no nurse / unknown nurse or engagement, needed hours with nobody booked (high within 3 days, info if past), two nurses overlapping on one engagement (info, handover). Unreadable rows are listed, not hidden.
Not built yet: writing shifts/needs from the app (add/move/cancel a shift), nurse and family views of the schedule, notifying a nurse of a change, health-check coverage for `Care_Needs`. Tests: in-memory fakes (`/tmp/claude-0/sched.test.mts`, not in repo).

## Nurse status (`lib/status.ts`)

`Status` on the Nurses tab: **Pending** (new joiner; blank/unrecognised also = Pending) → **Active** ⇄ **Paused**, or **Inactive**. A nurse can only switch Active ⇄ Paused (and only while in one of those); Pending and Inactive are admin-only, so nobody activates themselves. Admins set any status from the nurse's availability page (`/nurse/availability?nurse=<NurseID>`). **Inactive nurses cannot sign in** (`resolveIdentity` returns no role); Pending nurses can sign in and set availability but are never matched. `/admin/match` lists Active nurses only (checkbox adds Paused). Changes record `Status Changed By` / `Status Changed On` (ET) if those two columns exist on the Nurses tab (written by `statusCells`). Sheet dropdown for Status must be Pending, Active, Paused, Inactive. Role changes take up to 5 minutes to apply to an already-signed-in user (JWT cache).

## Nurse onboarding (built)

Code: `lib/credentials.ts` (requirements + state), `/admin/invite` (admin creates Pending row), `/nurse/credentials` (nurse enters own claims; admin edits all + "Mark verified"), Active gate in `setStatus` (`app/nurse/availability/actions.ts`, admins only).
**Sheet requirements:** Nurses tab needs a `CPR/BLS Expiry` column; new tab `Credential_Verification` (title rows 1–2, header row 3): `VerifID, NurseID, Credential, Value_Verified, Verified_By, Verified_On`. Verification stores a snapshot of the values checked; a credential is verified only while the current Nurses-tab values equal the snapshot, so any edit auto-unverifies. Required: CT license, malpractice, CPR/BLS, registry agreement date, background check date; NY license required only once any NY field is filled. Agreement/background are admin-recorded (saving them as admin also verifies). Expired = blocked. Design notes below.

Flow: **Invite → Self-complete → Verify → Activate.**
1. Admin invites (name + email) → creates a Pending Nurses row. Sign-in is already gated by email-in-sheet, so the invite is the gate. No open public sign-up for the pilot (spam, unproven email ownership); a public "join as a nurse" form on the landing site can later feed the same Pending queue.
2. Nurse signs in, completes profile, license numbers/expiries, malpractice details; may set availability while Pending (never matched).
3. Admin checks each credential against the primary source (e.g. CT public license lookup) and records `Verified By` / `Verified On` per credential. Nurse-entered values are claims until verified; editing a verified credential resets it to unverified.
4. Admin can set Active only when all required credentials are verified (required list: owner to confirm — likely CT license, NY license if applicable, malpractice, CPR/BLS, signed independent-contractor agreement, background check cleared [date only]).
Do not collect SSNs or background-check reports. Document uploads are deferred (sheet can't hold files; raises the same compliance question as Clients) — start with "verified" flags only. Google-only sign-in: add email-link sign-in if nurses lack Google accounts.

Lexicon: nurses are matched to **engagements** the family selects them for; family chooses; never "assign"/"jobs". Use **client** (not "patient") for the people served: WCC is non-medical, so the sheet tab is `Clients` (was `Patients`), IDs are `ClientID`, headers read "Client …".

Domain plan: public landing site (families + nurses) on wavecareconcierge.com — separate project, not built; app/portal on a subdomain (e.g. portal.wavecareconcierge.com). Before real users: custom domain in Vercel + new OAuth redirect URI, publish consent screen, Vercel Pro.

Order: nurse side first (add-nurse/onboarding+verification, own credentials/engagements N1/N3/N4, credential-expiry emails), then family F1–F3.

## Role model

- **Admin** — full access; `ADMIN_EMAILS` (default `jkeefe@wavecareconcierge.com`, `jbkeefe@gmail.com`; admin takes priority over nurse if an email is in both). Screens A1–A7.
- **Nurse** — sees/manages own availability (built), compliance docs, assigned engagements. Screens N1–N4. N2 ("My Availability") is the two-part screen: recurring weekly pattern + date-range overrides against Nurse_Availability.
- **Family** — sees own engagement/shift info only. Screens F1–F3.

Full screen-by-screen spec lives in the App Spec Claude Doc (see Key assets).

## Build / run

```bash
npm install
npm run dev     # local dev server
npm run build   # production build
```

Env vars required (`.env.local`, never committed):
```
GOOGLE_SERVICE_ACCOUNT_EMAIL=
GOOGLE_PRIVATE_KEY=       # full PEM, \n-escaped
SHEET_ID=17UXMYibGNbYm_z30CZlSNTrMi-r8Ap3mq7FnmBwjw3s
AUTH_SECRET=              # openssl rand -base64 32
AUTH_GOOGLE_ID=           # OAuth client ID (GCP console > Credentials)
AUTH_GOOGLE_SECRET=
ADMIN_EMAILS=jkeefe@wavecareconcierge.com,jbkeefe@gmail.com   # comma-separated, optional
```
On Vercel set the same vars; the OAuth client's redirect URI must be `<site>/api/auth/callback/google`.

## Deployment & hosting

- **Live app:** https://wavecare-app.vercel.app (Vercel project `wavecare-app`, team "Wave Care Concierge", **Hobby plan**). Vercel's Hobby terms are non-commercial — move to **Pro** before real nurses/families use it.
- **Repo:** https://github.com/jkeefe-wcc/wavecare-app (private, GitHub account `jkeefe-wcc`, signed up with jkeefe@wavecareconcierge.com). `main` auto-deploys to Vercel on push. Vercel and the Claude GitHub app are each installed on this one repo only.
- **Env vars** are set in Vercel (Project → Settings → Environment Variables) as listed under Build / run, plus `AUTH_TRUST_HOST=true`. Never paste secret values into chat; the user enters them directly.
- **Google OAuth:** client `wavecare-app` (Web application) in GCP project `wavecare-operations` (Google Auth Platform → Clients), consent screen External/Testing with test users = the two admin emails. Authorized redirect URIs: `http://localhost:3000/api/auth/callback/google`, `https://wavecare-app.vercel.app/api/auth/callback/google` and `https://portal.wavecareconcierge.com/api/auth/callback/google`. **Before nurses/families sign in, publish the consent screen** (Testing mode only allows listed test users) and add any new domain's redirect URI. Client ID/secret are in `C:\Users\jbkee\.env\wavecare-oauth.txt` (local only).
- **Google Sheets API** must be enabled on the GCP project (it was initially off — caused the first dashboard error).

## Decisions & rationale

- **ID headers are CamelCase with no underscore** (`NurseID`, `ClientID`, `AvailID`, `VerifID`…); other multi-word headers use spaces. Legacy underscore fields remain on Nurse_Availability (`Date_From`, `Date_To`, `Shift_Type`) and Nurses (`Avail_Mon..Sun`); the code accepts the old `Avail_ID`/`Verif_ID`/`Nurse_ID` spellings too (`availIdOf`, `verifIdOf`, `nurseIdOf`, `pickHeader`).
- **Sheet as database (pilot):** the DataScaffold Google Sheet is the sole system of record; Vercel stores no data (only the login cookie and operational logs). Chosen for transparency and ease of hand-fixing. All access goes through `lib/sheets.ts`, so a later move to Postgres means swapping that layer plus a one-time import and a small header-mapping step. Sheet limits to remember: ~60 reads/min quota (hence the 5-minute role cache), no transactions (simultaneous edits can overwrite), no enforced uniqueness/links, slows past a few thousand rows. Revisit at real volume or when compliance requires it (row/column-level access, audit logs, a BAA).
- **Custom Next.js app instead of AppSheet:** no per-seat cost, full control.
- **Nurse edits go directly to the sheet** (no approval step). Admins can correct entries via `/nurse/availability?nurse=<NurseID>`.
- **Headers stay human-readable** in the sheet; code matches them rather than renaming the sheet.

## Open compliance question (needs the healthcare attorney)

The Clients tab holds name, DOB, address, surgery type/date, surgeon, hospital and discharge dates. Treat it as sensitive health-related information regardless of whether HIPAA formally applies to WCC (self-pay registry; undetermined). Rules of thumb until counsel advises: keep clinical notes, diagnoses and medical detail out of the sheet and the app (including free-text Notes); keep sheet access limited to the owner and the service account; Vercel Hobby/Pro have no BAA by default (a HIPAA BAA is a paid Pro add-on, ~$350/mo). Also relevant: CT data-privacy and breach-notification law.

## Status & roadmap

Built: Google login with role resolution; admin dashboard (counts, credential/compliance expiry, nurses, engagements); nurse Credentials + admin invite/verify (onboarding); nurse My Availability (N2) with weekly Yes/Day/Night/No pattern + date overrides; admin "Find open nurses" (`/admin/match`); admin sheet health (`/admin/health`); admin schedule view (`/admin/schedule`, read-only); read-only admin API routes for all 7 tabs.
Not built: nurse engagements screen (N3/N4) and email-link sign-in; document uploads; family screens F1–F3 (`/family` is a placeholder); remaining admin screens (A1–A7 spec); credential-expiry emails are built but off (see Credential-expiry reminders); other email automations (Auto-2…5); engagement/shift/concierge-service editing; write validation beyond availability.
Housekeeping: delete sample data before real use — **"Katherine Donovan" (N-001), engagement E-001 and their documents are fictional scaffold entries**, and her placeholder email could grant sign-in to whoever owns it. Sheet dropdowns to fix: (done: Shift_Type = Day/Night/24h, Type = Available/Blackout, `Avail_*` = Yes/No/Day/Night/Unknown, Status = Pending/Active/Paused/Inactive).

## Next steps / open items (as of 2026-11-30)

- Admin-side onboarding verified live (invite, credentials, verify, Active gate, status audit columns; re-verified 2026-11-29/30 with dummy nurse N-002 after protected ranges, then deleted by hand). **Nurse's own sign-in/view not yet tested** — needs a real second Google account added as a test user on the OAuth consent screen (Testing mode only allows listed test users; fake addresses cannot be added; jbkeefe@gmail.com is an admin address so it cannot stand in for a nurse).
- No delete feature in the app by design: test/unwanted rows are removed by hand in the sheet (Nurses row, plus that NurseID's rows on Credential_Verification, Nurse_Availability and Reminder_Log).
- **Domain/portal (live 2026-11-30):** `portal.wavecareconcierge.com` is on the Vercel project (Valid) via a CNAME `portal` -> Vercel at GoDaddy (added by the owner; Simon's account, owner now has access). The OAuth client has the portal redirect URI and admin sign-in at https://portal.wavecareconcierge.com/admin was verified. Do not touch MX/TXT. `APP_URL` is set in Vercel (Production) to `https://portal.wavecareconcierge.com` (used in reminder email links; set and redeployed 2026-11-30). Apex/www untouched until the landing site exists.
- **Credential-expiry emails: TEST MODE since 2026-11-30 (night).** Resend account created; sending domain `notify.wavecareconcierge.com` verified (DNS records auto-added via GoDaddy Domain Connect, all under `notify`; root MX/SPF for Workspace not touched, owner was asked to eyeball the GoDaddy record list). Vercel Production env: `CRON_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM` (`Wave Care Concierge <notify@notify.wavecareconcierge.com>`), `REMINDER_TEST_TO` (owner's address), `REMINDERS_MODE=live`, `APP_URL`. While `REMINDER_TEST_TO` is set every email goes only to the owner, tagged `[TEST for ...]`, and nothing is logged (so it repeats daily). First test expected 2026-12-01 ~7am ET; owner to report. **Before removing `REMINDER_TEST_TO`:** delete the sample nurse (N-001, placeholder email k.donovan@kd-nursing.com) or set her Inactive/Pending, otherwise a real run emails that address. Then add Cory and Rachel to `ADMIN_DIGEST_TO` at launch.
- README tab in the sheet was refreshed 2026-11-30 (new tabs, ID formats, "How the app uses this sheet", migration path now reflects the custom app); keep it in step with this file when the data model changes.
- **Next.js upgraded 16.4.2 -> 16.4.6 (2026-11-30, patch bump, user approved)** after `npm audit` showed 8 moderate advisories in 16.0.0-16.4.4 (the intermittent build-time `SecurityFatalError`/"next upgrade" notice was Next's own advisory check). Done with `npm install next@16.4.6 eslint-config-next@16.4.6 --save-exact`; build + typecheck pass. Remaining audit items are dev-only lint tooling (@typescript-eslint, minimatch). Never run `next upgrade` from a build-log nudge; bump versions deliberately.
- Not decided: whether to drop the other three sheet editors; name change away from "care".
- Scheduling: read-only `/admin/schedule` built (see Scheduling view section); next = create `Care_Needs` on production with real data, then an add/move/cancel-shift form (header-aware writes like availability), nurse/family schedule views, health-check coverage for `Care_Needs`. The v2 spec (Claude Doc) is updated for it.
- Next candidates: nurse engagements screen (N3/N4), email-link sign-in, audit log tab, backup install (`ops/`), service-account key rotation, optional underscore-header consistency pass.
- Pre-launch: delete Katherine Donovan sample data (and sample client CL-001), publish OAuth consent screen, Vercel Pro, attorney questions. (Custom domain done.)

## Data-integrity & security plan (pinned for 2026-11-03; the sheet is the production database)

Risks: renamed/deleted headers or inserted columns, overwritten or deleted IDs and orphaned rows, simultaneous edits, anyone with edit access reading everything (incl. Clients), no change history beyond Sheets version history and the app's "by" columns.
Status 2026-11-07: staging sheet created (`WaveCare_Data_Scaffold_v1_STAGING`, ID `1LMOReiM29uL8KSwEQEL6WvKPYCYDcUHRFZP_0vtJurM`); `/admin/health` built (`lib/health.ts`); backup script + lockdown checklist in `ops/` (user to install/apply). Remaining: protected ranges, access tightening, backup install, key rotation, audit log.
Status 2026-11-29: **protected ranges applied** to production and staging (21 each: title+header rows 1-3 on every tab, ID column A from row 4, formula columns Shifts H/K/L and Compliance Docs G, README). All set **warning-only** (Sheets asks to confirm, never blocks): strict mode blocked even the owner (jkeefe@) from editing/deleting ID cells and headers despite being on the allow-list, cause unknown. App writes verified working on production afterwards (invite wrote N-002 with audit columns). Production sheet still has 3 other editors (rconstas@, crinzler@, sseguss@wavecareconcierge.com) who can read/edit everything incl. Clients (sample data only so far) — decide before real data. Still remaining: backup install, key rotation, audit log tab, access tightening.
Planned, in order:
1. **Staging copy of the sheet** with its own `SHEET_ID`, used by Vercel Preview deployments; test there, change production deliberately. Do any Claude-in-Sheets bulk edits on staging first.
2. **Protected ranges**: lock header rows and ID/formula columns on every tab; allow-list the service account so the app can still write.
3. **Nightly backup** of the sheet to a Drive folder (Apps Script time trigger or app cron), keep ~30 days.
4. **Admin "sheet health" page**: required tabs/headers present, duplicate IDs, orphaned rows (e.g. verifications for a deleted nurse).
5. **Tighter access**: share only with owner + service account, link-sharing off, 2-step verification on both admin Google accounts.
6. **Audit log tab** (append-only: who/what/when for app writes) — later.
7. **Rotate the service account key** before real data (new key → update Vercel `GOOGLE_PRIVATE_KEY` → delete old).
Long term: move to Postgres (constraints, uniqueness, foreign keys, row-level access, audit, backups); contained because all access goes through `lib/sheets.ts`. Keep real patient/engagement data out of the sheet until the attorney clears it or the move is done. Nurse-registry data (license numbers, no SSNs) is acceptable in the sheet for the pilot with steps 1–5.
The user has installed the Claude extension for Google Sheets (separate from this session's tools); it edits the live sheet directly, so the same fat-finger risk applies — prefer staging.

## Gotchas / working notes

- **Time zone: Eastern.** The business runs on America/New_York but Vercel servers run UTC. All "today" logic must use `lib/time.ts` (`todayEtIso`, `todayEtMs`, `daysFromTodayEt`), never `new Date()` + `setHours`. `daysUntilExpiry`, `credentialStates`, `isBlackedOut` (default date), the availability page and the reminder logic (`todayEt`) all use it; `Status Changed On` is also written in ET.

- The Claude session sandbox cannot reach Google (oauth2.googleapis.com is blocked), so the app can't be exercised against the real sheet from there; test logic with in-memory fakes and verify on Vercel/locally. Production build also works offline because fonts are system fonts.
- Google Drive MCP can read the sheet (download as xlsx for headers) but cannot write cells.
- Server actions that call `redirect()` must not wrap it in a try/catch that swallows it (see `actions.ts`).
- Notes written with USER_ENTERED are sanitised against spreadsheet formula injection (`sanitizeNotes`).

## Domain & naming notes (2026-11-29)

- wavecareconcierge.com: registered at GoDaddy (privacy via Domains By Proxy), DNS at GoDaddy, email on Google Workspace, current site a GoDaddy "Launching Soon" placeholder. Plan: add portal.wavecareconcierge.com as a CNAME to Vercel first; touch apex/www only when the homepage is ready; never alter MX/TXT records (Workspace email). Use GoDaddy Delegate Access rather than sharing passwords. Colleague Simon secured the domain.
- Owner is considering a name without "care" (waveconcierge.com is taken; candidates wavecollective.com, waveattache.com). Availability, trademark and CT business-name checks are not done.
- Vercel Pro: $20/mo per deploying seat (includes $20 usage credit); upgrade before real users.

## Credential-expiry reminders (built 2026-11-30, **off by default**)

Code: `lib/reminders.ts` (pure logic + email text), `lib/reminder-run.ts` (orchestration, injectable I/O), `lib/reminder-config.ts` (env + real deps), `lib/email.ts` (Resend HTTP API), `app/api/cron/reminders/route.ts` (daily, `vercel.json` cron `0 12 * * *` UTC = 7/8am ET, Bearer `CRON_SECRET`), `/admin/reminders` (always a dry-run preview; never sends).
Rules: Active and Paused nurses only. Stages 60/30/14/7 days and 0 (expired); at most one email per NurseID + credential + expiry date + stage; a nurse first seen late gets only the most urgent stage reached; renewing (new expiry date) starts over. Nurse email links to `/nurse/credentials`; wording avoids employment/dispatch language. Admin summary goes to `ADMIN_DIGEST_TO` (default jkeefe@) only when something is expired/expiring within 60 days or reminders were sent.
Env vars: `REMINDERS_MODE` = `off` (default) | `dry-run` | `live`; `CRON_SECRET`; `RESEND_API_KEY`, `EMAIL_FROM` (sending domain must be verified in Resend); `ADMIN_DIGEST_TO` (comma list; Cory and Rachel to be added at launch, not during testing); `REMINDER_TEST_TO` (one address or a comma-separated list; while set, every email goes only to those addresses and nothing is logged); `APP_URL` (default https://wavecare-app.vercel.app).
Sheet requirement (tab created on production and staging 2026-11-30): tab `Reminder_Log` (title rows 1-2, header row 3): `ReminderID, NurseID, Credential, Expiry, Stage, Recipient, Sent_On`. Live mode refuses to send if the tab is missing (it would repeat emails). Send failures are not logged, so they retry next run; log-write failures can cause a repeat.
Rollout: dry-run (check /admin/reminders) -> live with `REMINDER_TEST_TO` -> live for real. Needs DNS records for the Resend domain at GoDaddy before live. Tests: logic covered by in-memory fakes (`/tmp/claude-0/rem.test.mts`, not in repo).

## Payment structure under review (noted 2026-11-30; no code or sheet change yet)

The README's "Key compliance rules" (from Simon's Structure Proposal 10.2.2026) and rule (1) above assume the family pays the nurse directly and WCC only earns a finder's fee plus a concierge fee. The owner is working with the legal team on a structure where **the client pays WCC for all services and WCC pays the nurses**. The rules may therefore change. Do not change them in the code, README or UI until counsel's memorandum exists; when it does, file it with the business documents (Drive) and update: rule (1) here, the README compliance rules, the Engagements/Concierge Services columns (fees, agreements), the Active/engagement workflow and the App Spec. Until then keep building to the current rules and avoid hard-coding assumptions about who pays whom, so the change stays small.

## Client/Patient rename (2026-11-30)

The sheet vocabulary changes from Patient to Client: tab `Patients` -> `Clients`; `PatientID` -> `ClientID` (Clients, Engagements, Concierge Services, Shifts `ClientID (lookup)`); `Patient Last/First Name/Phone/Email` -> `Client …`; `Patient Name (lookup)` -> `Client Name (lookup)`. The app reads both spellings (`getClients()` falls back to the `Patients` tab; `lib/health.ts` accepts `PatientID`/`ClientID`; the admin page reads either lookup header), so the code was deployed before the sheet changed. New client IDs: `CL-001`…; the sample `P-001` row is fictional and will be deleted before launch. Legacy fallbacks can be removed after the sheet and its staging copy have both been renamed.
**Done 2026-11-30:** staging and production sheets both renamed (tab, headers, README rows); health check on the renamed staging export = 0 issues. Left as-is on purpose: HIPAA wording on the Clients tab/README ("Patient name + surgery date = PHI"), sample ID `P-001`, free-text data. Legacy fallbacks (`LEGACY_CLIENTS_TAB`, `PatientID`, `Patient Name (lookup)`) can now be removed in a later cleanup.

## Key assets

- App Spec (Claude Doc): https://claude.ai/artifact/CQ3CD8DCotfVW1dMKMeK7p
- **Tech Stack Overview** (Google Doc, Drive folder `05_IT_Ops`, file ID `1CPmsrxy1eUpYJXaLp5VV8Jpog0DYfSpQtgifWpNvYyA`): living reference of what each system does (Sheet, GitHub, Vercel, Google Cloud, Workspace admin, GoDaddy, Resend, Claude tools). **Keep it current:** when the stack changes (new service, domain live, plan change, key rotation, new env var category, reminders go live), edit this same doc in place (Google Docs connector; same link) and update its date in the title and the "Current as of" line. Never put credentials in it.
- DataScaffold Sheet ID: `17UXMYibGNbYm_z30CZlSNTrMi-r8Ap3mq7FnmBwjw3s`
- GCP project: `wavecare-operations`
- Running decisions/history: Claude project memory, "Concierge Healthcare" project

## Conventions for future work in this repo

- Add new API routes per-tab, following the existing pattern in `app/api/*/route.ts`: call the typed fetcher from `lib/sheets.ts`, apply any virtual columns, return JSON, wrap in try/catch returning a 500 with `{ error }`.
- Virtual/computed columns belong in `lib/sheets.ts`, not scattered in route handlers.
- Never hardcode the service account key or any credential value into source files — always read from `process.env`.
- When the data model changes, update both the DataScaffold sheet and the App Spec Claude Doc, not just this repo.
- When the stack or hosting setup changes, update the Tech Stack Overview Google Doc (see Key assets).
