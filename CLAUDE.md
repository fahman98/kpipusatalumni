# KPI Dashboard · Pusat Alumni UPSI

Static PWA on Vercel (auto-deploys `main`), data in Firebase Firestore (SDK 8,
CDN). No build step except Tailwind. Maintained by one contract staff member
at Pusat Alumni (Komunikasi & ICT). Full change history: `git log` and the
descriptions of PR #2 to #8.

## Working with the owner
- Chat in Manglish ("aku"/"kau"). UI text, toasts and official copy: formal
  Bahasa Melayu (DBP spelling), friendly not stiff. No Indonesian words.
  Compounds stay apart: "kemas kini", "dikemas kini", "mengemas kini"
  (joined only with a circumfix: "dikemaskinikan").
- Never use em dashes (—) in anything you write; a hyphen is fine.
- Dates DD/MM/YYYY (`toLocaleDateString('en-GB')`), money `RM 1,234.00`.
- When there are options, recommend one and say why. Ask with clickable
  buttons. Say plainly when unsure or when the owner's idea has a better way.
- Explain code changes in plain language.

## Data safety (top priority)
- The owner cannot easily re-enter lost data. Never write to live Firestore
  from a session, and never press reset / delete in a live app.
- Test with `tests/` (see `tests/README.md`): `cd tests && npm install`
  once, then `node run.js` (42 scenarios, ~6 min) against `mock-firebase.js`,
  which records every write instead of sending it. Clock pinned to
  29/10/2026. Add a scenario to `tests/run.js` for each behaviour change;
  extend the mock's seed data rather than touching live data. The proxy
  blocks Firebase/CDNs from the container anyway.
- Changing a stored data shape: stay backward compatible, never migrate
  existing docs in bulk; convert a record only when the admin next saves it
  (see Takwim `status` below).
- `firestore.rules` deploys manually (Firebase Console). Code must not rely
  on a rules change unless the owner deploys it.

## Files
- `index.html` all markup and modals; `style.css` custom CSS; `tailwind.css`
  generated (never hand-edit); `sw.js` service worker.
- `js/main.js` boot, auth flow, dashboard render, PDF report, table view.
- `js/api.js` every Firestore read/write, audit log, clone/reset, backup.
- `js/ui.js` cards, details modal, confirm/input modals, formatting.
- `js/status.js` status tiers and pace logic. `js/charts.js` Chart.js.
- `js/takwim.js`, `js/penjanaan.js` the two other tabs. `js/admin.js` login,
  logout, idle logout. `js/history.js` audit log viewer. `js/todo.js` admin
  "Perlu tindakan" panel (read-only). `js/tugasan.js` Tugasan dokumen data
  helpers, the task editor, "Agih tugasan" + "Senarai staf" sheets (admin
  only). `js/tugasan-view.js` the admin-only Tugasan tab. `js/admin-table.js` admin desktop
  table (borrows the hidden cards' buttons). `js/calendar.js` Takwim
  "Simpan ke kalendar" (Google link + .ics, read-only). `js/welcome.js`
  poster sambutan overlay (read-only). `js/auth.js` admin
  allow-list `ADMIN_EMAILS` (`alumni@upsi.edu.my` unit account +
  `fahman@upsi.edu.my`, the owner's own, since 16/11/2026; mirrored in
  `firestore.rules`). A new admin email must exist in Firebase Auth
  before the rules naming it are published (else anyone could sign up
  with it). Owner chose to keep alumni@ so the unit never loses access.
  Same file: `ASET_EMAILS` (alumni@, fahman@, `farhiah@upsi.edu.my`) for
  the Aset tab, mirrored in rules `isAset()`.
- Tab Aset (19/11/2026): `js/aset.js` plain logic (status list, CSV parse /
  export, import diff), `js/aset-api.js` EVERY aset Firestore read/write
  (kept out of api.js), `js/aset-view.js` the tab, Mod QR and print.
  `js/vendor/qrcode.js` = qrcode-generator 1.4.4 (MIT) vendored unchanged,
  loaded on first use, precached for offline; Tailwind scans `js/*.js` only
  so vendor words never become classes.

## Data model (`artifacts/{appId}/public/data/...`)
- `kpi-{year}/q1..q4` `{ title, subtitle, kpis: [...], footerDate }`. Values
  are CUMULATIVE year-to-date: saving Qn carries the value to later quarters
  that still hold the inherited value. Targets are annual.
- KPI: `{ id, name, icon, target, value, isPercentage, isCurrency,
  description, updatedAt, details? }`; `details.type` is `breakdownList`
  (items `{id?, name, value, bulan?, tarikh?, tarikhTamat?, hadir?}`),
  `list` or `progressList`. Penjanaan = KPI id `pendanaan`, read from `q4`.
- `takwim-{year}/main` `{ events: [{ id, title, date, dateTo, location,
  status, notes, createdAt }] }`. Events without a `status` key are legacy:
  the status word lives in `notes` (read via `eventStatus()/eventNotes()`).
- `tugasan/{year}` `{ programs: [{ key, kpiId, name, tarikh, tarikhTamat?,
  tasks: [{ id, jenis, pic, tarikhAkhir, link, selesai }], updatedAt }] }`
  and `tugasan/staf` `{ staf: [{ id, nama, emel }] }`: ADMIN-ONLY read and
  write (rules `isPrivate`), never inside the public KPI docs. `key` =
  `id:{item.id}`, or `n:{name}|{tarikh}` for records saved without an id.
- Asset check (private, rules `isAset`; all names in `isPrivate`):
  `aset/{encodeURIComponent(kod_aset)}` master `{ kod_aset, keterangan,
  id_owner, owner, cost_centre, cc_keterangan, bangunan, bilik, aktif,
  nota_tetap, dikemaskini_pada }` (changed only by an import; never
  deleted, missing ones get `aktif: false`); `aset-bilik/{kod}` `{ kod_bilik,
  nama }`; `aset-kitaran/{k-YYYYMMDD-HHmmss}` `{ nama, status aktif|ditutup,
  dibuka_pada, ditutup_pada, dibuka_oleh }` with `semakan/{assetDocId}`
  `{ kod_aset, bilik, discan, status, catatan, discan_pada, discan_oleh,
  dikemaskini_pada, dikemaskini_oleh }` (exists only once opened in that
  cycle); `aset-tetapan/umum` `{ kitaran_aktif }`. One active cycle.
- `meta/{year}` `{ label }` last-updated footer. `audit-logs/{auto}` admin
  read-only, append-only. Since 29/10/2026 entries carry `deleted` / `before`
  snapshots and `oldValue`; older ones only ids.

## Key behaviour (decided with the owner)
- Status colour = pace-adjusted: `pct / expectedFraction` where expected is
  quarter/4, capped at the share of the year elapsed. Thresholds stay 75/30
  (`STATUS_THRESHOLDS`) so a finished Q4 matches the old meaning.
  `isPercentage` KPIs are not pro-rated. Shown % stays vs annual target.
- Quarters not yet begun: tabs muted, history chart leaves them empty.
- Reset / Salin Struktur act on the SELECTED year from the year before;
  reset needs the year typed and downloads a JSON backup first. Since
  17/11/2026 the record lists of kembara / bicara / ziarah / pendanaan
  (`RECORD_LIST_KPI_IDS` in cloneFromYear) start EMPTY in the new year
  (they are that year's programmes / entries); other lists keep their names
  with value 0. Year selector = last year, this year, next year (dynamic);
  everything else is per year already, so a new year needs no code.
- Admin session: SESSION persistence + idle logout after 30 min (warn at 28).
- Full backup button reads years from `BACKUP_FIRST_YEAR` (2020) to next year.
  Since 29/11/2026 the file also holds, per year, `tugasan` and
  `dokumenAwam`, and once `tugasanStaf` and `aset` (`readAsetBackup` in
  aset-api.js: master, bilik, tetapan, kitaran, semakan per cycle); not
  `tugasan/robot` or audit-logs. A private part the account cannot read
  is listed in `tidakDisertakan` and named in the toast (mock flag
  `asetDenied`); the rest still downloads. The UI says the file holds
  staff names and emails, so keep it in a non-public Drive.
- Logos are 240px-tall 256-colour PNGs. App icon (since 01/11/2026): three
  rising white bars + gold target line (`#FFC24B`) on `#1747A6`, drawn as SVG
  and rendered to every PNG size; maskable keeps all marks inside the 80%
  safe circle, apple-touch-icon is full-bleed.
- PWA layer: offline notice shows the last server sync time (`getLastServerSync`
  in api.js); a new service worker shows "Versi baharu tersedia" and still
  auto-reloads only while the tab is hidden; install sheet / iOS guide once
  per session; manifest `id` is pinned to `./index.html` (changing
  `start_url` without it would orphan installed apps); shortcuts open
  `?tab=takwim|penjanaan`. Since phase 4a `theme_color` / meta theme-color
  are `#FFFFFF` (main.js `syncThemeColor` sets `#1F2937` in dark mode) and
  the iOS status bar style is `default`, to match the white app bar.
- Design source: claude.ai canvas "Redesign KPI Pusat Alumni" (owner's).
  Built: phase 1 (PWA layer + icon), phase 2 (phone dashboard), phase 3
  (Takwim chips + "Hari ini", Penjanaan balance + quarter summary, Butiran
  overview + full page on phones), phase 5 stage 1 (admin: value editor,
  delete preview, "Perlu tindakan", Takwim chip/section "Selesai"), phase 5
  stage 2 (full-screen add forms), phase 4a (brand colour #1747A6 everywhere
  incl. the PDF, white app header), phase 4b (desktop dashboard body), 4c =
  phase 5 stage 3 (admin desktop table). The whole canvas is now built.
- Admin desktop (4c, `js/admin-table.js`): admin at >= 1024px gets
  `body.admin-desk-on`: `#admin-desk` table (kind, value / target,
  achievement, actions) + `#admin-aside` ("Perlu tindakan" moved in by
  `syncAdminLayout`, and a "Simpanan" box that only states online/offline,
  plus a link to Sejarah Perubahan). Cards stay in the DOM hidden; every
  table button clicks the same button on its card (like the phone KPI
  sheet), so the module writes nothing. The Jadual toggle and executive
  table are hidden there; filterDashboardCards also filters `.admin-row`.
- Dashboard body (4b): `#dash-top` = page heading + `#quarter-toolbar`
  (segmented quarters, "Laporan PDF", Jadual/Kad toggle); on phones it
  moves above the hero (order -1). `#dash-summary` = hero + `#stats-bar`
  (three status cards; the old "Jumlah KPI" card is gone, clicking an
  active card again clears the filter), side by side from lg. One hero for
  all widths (`.hero-mobile`, filled by `updateMobileHero`; phones add the
  count buttons, sm+ adds `#hero-caption` and the Pecahan button); the
  gauge canvas is gone (`renderGaugeChart` returns early without it).
- KPI card template = `.kpi-card-v2`: status chip, value / target, bar
  with pace marker, "% daripada sasaran" + trend, Butiran + history
  (`.has-details` shrinks history to an icon), info / settings buttons.
  Hook classes (show-details-btn, show-chart-btn, edit-kpi-btn,
  settings-btn, info-btn, progress-bar, kpi-percentage-display, ...) are
  used by main.js, the phone KPI sheet and filterDashboardCards: keep them.
- Phones: no text cut off with an ellipsis (owner: looks unprofessional).
  Let headings wrap, shorten button labels below sm (keep the full one in
  aria-label); scenario "phone text not cut off" scans every view and all
  four quarters at 360px. The mock carries live-style quarter titles /
  subtitles ("Suku Keempat", "(Oktober - Disember 2026)") so long text is
  exercised. Phone app bar: "Dashboard KPI" + short line "Suku 4 · Okt -
  Dis 2026" (`shortQuarter`); the full line goes to `#page-heading` (md+);
  print keeps "Dashboard KPI 2026" and both logos.
- KPI icons: always `kpiIcon(kpi)` (ui.js), never `getPhosphorIcon(kpi.icon)`
  directly. A stored icon the app knows is kept; a missing / unknown one or
  the generic bar chart is picked from the KPI's id / name
  (`KPI_ICON_RULES`, following the canvas), so KPIs don't repeat one
  icon. Read-only: the stored `icon` is never rewritten. Tetapan KPI has
  no icon picker (owner chose the code mapping).
- Icons: only the Phosphor DUOTONE stylesheet loads (`ph-duotone ph-*`);
  `ph`, `ph-bold` classes render nothing. Otherwise use Font Awesome.
- App header (`#app-header`, outside `#dashboard-container`, sticky): phones
  show app icon, `#main-title` + `#sub-title` (quarter), year, actions;
  md+ show logos, `#main-nav` (moved into the header), "Tahun" + year,
  theme, mode badge, and the title moves to `#page-heading` in the
  dashboard view (`setHeaderTitle` fills both). Print shows logos + title.
  Admin login stays in the footer on purpose (the design's big header
  button would invite the public to click it). Agreed for admin: "Salin struktur" stays on the empty-year
  screen only; native date pickers stay; the design's "Akan datang (Lalai)"
  status = empty status (follows the date); Sandaran / Sejarah / Zon Bahaya
  blocks stay; "Tambah ke takwim" from Kembara deferred.
- Admin value editor (`showInputModal` options icon / eyebrow / note /
  step / target): stepper, live "pencapaian selepas simpan" preview, note
  that the figure is the running total since January.
- Add / edit forms (Penjanaan, Takwim, Kembara-style "Tambah program") use
  the form sheet in ui.js (`formSheetHtml`, `closeFormSheet`, class
  `form-sheet`): dialog on desktop, full page on phones with Simpan in the
  header; on phones opening pushes a history entry so Back closes it (the
  Butiran popstate handler ignores a pop that lands on its own entry).
  Penjanaan: "Sumber kerap" chips (repeated names first, then latest, max
  5), new record defaults to this month, quarter hint, total after saving.
  Takwim status as radio cards (`name="takwim-status"`, '' = ikut tarikh).
  Count KPIs with dates (2026+) add programmes via `openProgramForm`
  instead of the old inline Butiran form; other KPIs keep the inline form.
  Save logic and payloads are unchanged.
- Delete dialogs (`showConfirmModal` options `preview {title, meta}` and
  `impact {text, strong}`) show the record and the new total, and say a
  copy stays in Sejarah Perubahan (true since the audit snapshots).
- "Pulihkan" in Sejarah Perubahan (history.js `restorePlan`): deletes that
  carry a copy (since 29/10/2026) can be put back after a blue
  (`tone: 'safe'`) confirm with a preview. Breakdown records go through
  `updateKpiBreakdownList(..., 'add', { quiet, auditExtra: { restoredFrom } })`
  (same duplicate check and carry-forward as a normal add; quiet returns
  'ok' | 'duplicate' | 'not-found' | 'offline' | 'error'); Takwim activities
  and whole KPIs via `restoreTakwimEvent` / `restoreDeletedKpi`, one
  transaction each, refused when the same id exists. Breakdown / KPI
  restores need the selected year = the entry's year. Logged as
  `restoredFrom` / RESTORE_KPI / RESTORE_TAKWIM; an entry with a logged
  restore shows "Sudah dipulihkan". Edits (`before`) are not reverted.
- Takwim activity details offer "Simpan ke kalendar" (everyone) when the
  activity has not ended and is not Dibatalkan: a Google Calendar link and
  an .ics download, as whole-day events (end date exclusive), with the
  notes and a link back to `?tab=takwim`.
- "Perlu tindakan" (admin, dashboard, hidden when empty): Kembara ended
  with no `hadir`; current year only: no Penjanaan record in the current
  quarter (from day 15 of it), no upcoming Takwim activity (next year's
  takwim counts). Reads q4 + takwim with one-off gets (`getQuarterOnce`,
  `getTakwimEvents`); buttons only open Butiran / the add forms. Mock flag
  `todos` (harness) raises all three.
- Butiran on phones is the same details modal styled as a full page (all
  admin add/edit/delete logic untouched). Opening it pushes one history
  entry so Android Back closes it; close/back/backdrop/Escape go through
  `dismissDetails()`. `openModal` fires a `modal-opened` event for this.
- Phone dashboard (<640px): quarter tabs above the hero, hero holds the
  status counts (they click the hidden `.stat-card`s, one filter path),
  KPI cards hidden and replaced by `.kpi-row`s built in `mobileListHtml()`.
  A row opens the focus modal as a "KPI sheet" whose actions click the
  hidden card's own buttons (details, chart, admin edit / settings /
  description), so every handler keeps one implementation. Cards carry
  `data-kpi-id`.

## Tab Aset (semakan aset alih, owner 19/11/2026)
- Why: the verifiers scan asset labels with the UPSI asset app, but labels
  hide behind furniture or fade. The tab shows a QR of the asset code on a
  laptop / tablet for the phone to scan, and remembers what is done. It
  does NOT replace the UPSI system and never talks to it.
- Users: alumni@, fahman@ (admins) and farhiah@ (aset only: public
  dashboard + Aset tab, badge "Mod Aset", logout, SESSION persistence and
  idle logout like the admin, no admin tools, cannot write KPI data). Login
  is the same footer form; `canSignIn()` lets either kind in.
- QR = the raw `kod_aset` only (no prefix / URL / spaces), level M, quiet
  zone 4, SVG, >= 70% of the smaller screen side and >= 260px. Tested with
  the UPSI app 18/11/2026 for `030-PO160200151-A00001`; odd codes
  (`PO250400032-00005`, `KK/15/03/6940/107011`) not yet tried in the app.
  Doc ids are `encodeURIComponent(kod)`; the QR always comes from the field.
- Statuses (`ASET_STATUS`, same spelling as the UPSI app, mirrored in rules
  `validSemakan`): BAIK is the default; LAIN-LAIN needs catatan (not saved
  without it; Seterusnya / Tutup wait).
- Mod QR: opening an unchecked asset marks it at once (set, not awaited, so
  it works offline) with a 6 s "Batal" (deletes the record); an already
  checked asset only shows "Sudah diimbas pada ... oleh ...". Status /
  catatan save immediately. Seterusnya = next unchecked in the room's
  kod order; none left -> "Bilik ini sudah selesai" and back to the rooms.
  Wake Lock while open; Back / Escape close it; no active cycle = read only.
- Pentadbiran: import CSV (columns of the KEW.PA-7 extract; preview of new
  / changed / missing / new rooms before writing; recomputed at confirm;
  batches of 450; OCR header text in `nama_bilik` is dropped), open / close
  cycles, room names. Import and cycle changes are refused until a guest
  read of `aset-tetapan/umum` is denied (`checkAsetRules`), i.e. the rules
  are live, and need a connection.
- Ringkasan per cycle + CSV export with BOM (unchecked rows say BELUM
  DIIMBAS). Cetak: A4, one room per page, 3 cm QR, check box.
- The real KEW.PA-7 CSV (staff names) is NOT in the repo: the owner imports
  it through Pentadbiran. Test data uses made-up names (mock flag `aset`).
- Not built from the original standalone spec: hash routing, SDK v10
  (this app is SDK 8), Google sign-in (email + password here).

## Before every push
1. Rebuild Tailwind when any class changes in `index.html` or `js/`:
   `npx --yes tailwindcss@3.4.17 -c tailwind.config.js -i tailwind.src.css -o tailwind.css --minify`
2. Bump the `?v=` on whichever of `style.css`, `tailwind.css`, `js/main.js`
   changed in `index.html`. Bump `CACHE_VERSION` in `sw.js` when its precache
   list changes (add new JS files there).
3. Run what CI runs: `node --check` on each JS file (copy to `.mjs` first),
   `node .github/scripts/check-refs.mjs`, `node .github/scripts/check-rules.mjs`,
   and confirm the Tailwind output matches.
4. `node tests/run.js` passes; `--shots` for desktop / phone screenshots.
   `node tests/robot.test.js` when `apps-script/Robot.gs` changes.

## Git workflow
- Work on the session's branch, open a PR only when asked. On "merge bro":
  open the PR, wait for CI `smoke` green, merge with `expectedHeadSha`, then
  reset the branch to `origin/main` and push it.
- Commit messages: imperative subject with a type prefix (`ui:`, `fix:`,
  `feat:`), body explains why.

- Poster sambutan (`js/welcome.js`, `#welcome-overlay`): full-screen poster
  over the dashboard on the dates in `WELCOME` (device's local day,
  inclusive), once per tab session, or any day with `?sambutan=1`. Layout
  from the canvas artboards "Poster sambutan" (owner's): navy ground, words
  (`kicker`, `title`, `text`, `note` in `WELCOME`) beside the poster on
  landscape screens >= 900px (fits 1024x768 projectors; poster follows the
  screen height); phones / portrait show poster, kicker and a full-width
  button, title kept for screen readers. Agreed changes from the canvas:
  no "Juruaudit" card (the poster already names her), app font instead of
  Manrope, "kunjungan sempena". The
  image src is set by the script so it is not downloaded on other days, and
  it is not precached. Closes by "Masuk ke Dashboard", a click beside the
  poster or Escape (listed first in ui.js `topOpenModal`). First use: ISO
  9001:2015 re-certification audit, 12-13/11/2026. Since 29/11/2026 no
  poster is set (`WELCOME = null`, the comment in welcome.js shows the
  entry to fill in) and that image is deleted (it stays in git history:
  the repo is public). Scenario "welcome poster" checks nothing shows while
  WELCOME is null, and runs the layout checks on a test poster (welcome.js
  served with a test entry and an SVG image, harness option `routes`).
  After each visit, delete the image and set WELCOME back to null.

- Tugasan dokumen (since 15/11/2026, `js/tugasan.js`) covers every
  programme of the dated KPIs `TUGASAN_KPI_IDS` = kembara, bicara, ziarah
  (owner, 16/11/2026). Admin Butiran rows of those KPIs get a "Dokumen x/y" /
  "Agih tugasan" button opening the "Agih tugasan" form sheet: tasks (Kertas kerja, Laporan, Maklum balas suggested; also
  Gambar, Senarai kehadiran, Lain-lain) with PIC from the staff list, due
  date (suggested: kertas kerja 14 days before, laporan 14 / maklum balas 7
  days after), Google Drive link (http(s) only, pasting one ticks Selesai)
  and Selesai. The editor is ONE component (`mountEditor(root, ctx)`,
  class-based, no ids inside) used in that sheet and, `wide`, as a table in
  the Tugasan tab's desktop panel (own "Simpan perubahan"). "Senarai staf"
  is its own sheet (`#staf-modal`, `openStafSheet`): name + UPSI email per
  staff, per-staff active / late counts, "Tiada emel" warning; reached from
  "Urus senarai staf" under every PIC, the "Senarai staf masih kosong" note
  and the tab. Form sheets stack on phones: each pushes its own history
  entry and Back closes the top one (ui.js `sheetStack`; main.js Butiran
  popstate ignores pops landing on a `formSheet` entry).
- Tugasan tab (`js/tugasan-view.js`, canvas artboards Tugasan-*, built
  16/11/2026): admin-only `#view-tugasan`, nav tabs `.tugasan-nav` (header +
  bottom bar, hidden for guests via `syncTugasanNav`; `switchView('tugasan')`
  falls back to the dashboard for guests) with a red `.tugasan-nav-badge` =
  late tasks of the current year (set by todo.js and the tab). Four cards
  (Lewat / Belum siap / Selesai = task counts, Belum diagih = programmes with
  no tasks within 30 days of today) that filter; robot line (aktif / tidak
  berjalan pagi ini after 36 h / gagal / belum berjalan); "Ikut program":
  list sorted lewat, belum, agih, selesai, tiada then newest; >= 1024px the
  chosen programme is edited in a panel beside it (leaving a dirty panel
  asks first), below that a row opens the sheet; "Ikut PIC": a card per
  staff (+ "Belum ada PIC", removed staff) with open tasks, done ones behind
  "Lihat n tugasan selesai", "Tambah emel" for staff without one; a task
  opens its programme. Agreed changes from the canvas: no "Emel peringatan"
  button (the robot reminds), app font, native date pickers, the Butiran
  button stays and opens the sheet. "Perlu tindakan" tugasan buttons open
  the tab filtered (`showTugasan({ filter })`). Files stay in Drive. Saves are refused until the admin-only rule for
  `tugasan` is live: `checkTugasanRules` reads `tugasan/staf` as a guest
  through a second, never-signed-in Firebase app and needs permission-denied.
  Logged as UPDATE_TUGASAN / UPDATE_STAF. "Perlu tindakan" adds overdue tasks
  (per PIC) and programmes within 30 days either side of today with no tasks
  (`inAssignWindow`).
  Mock flags `tugasan` (seed: two staff, Johor with a late Laporan) and
  `rulesOpen` (rules not deployed).
- Dokumen awam (owner, 17/11/2026, "pilih sendiri"): a finished Laporan /
  Maklum balas / Gambar with a link can be ticked "Paparkan kepada umum"
  (`task.awam`; `AWAM_JENIS` in api.js; Senarai kehadiran and Kertas kerja
  never: PDPA / budgets). `saveProgramTugasan` writes, in the same
  transaction, a public copy `dokumen-awam/{year}` `{ programs: [{ key,
  kpiId, name, tarikh, tarikhTamat?, docs: [{ id, jenis, link }] }] }`
  (public read / admin write under the existing catch-all rule, no rules
  change; written only when it changes). Butiran rows of the programme KPIs
  show those links to everyone (`decoratePublicDocs`). The robot opens the
  file to "anyone with the link, view" (`task.robot.awam` = { status
  dibuka | gagal, link, id?, mesej? }), closes it when unticked, retries a
  failure only when the link changes; the editor shows that status.
- Phase 2 = the robot (owner chose it over staff logins, 16/11/2026):
  `apps-script/Robot.gs` (+ `appsscript.json`, setup guide `README.md`,
  not deployed by Vercel) runs daily under the owner's own UPSI Google
  account (fahman@upsi.edu.my, whose Drive holds the folder), which must
  be Owner / Editor of
  the Firebase project; replies go to EMEL_BALAS. It creates a
  Drive folder per programme with a subfolder per task shared with the PIC,
  emails the PIC (on assignment, 3 days before due, late every 7 days max
  4; a moved due date restarts; the reminder says "tinggal N hari lagi",
  the late one "lewat N hari", and the folder is a "Buka folder Google
  Drive" button with the plain link under it; sender name and signature
  "Tugasan Dokumen · Pusat Alumni UPSI"; the dashboard calls it "Bot",
  owner's wording, 17/11/2026), and ticks Selesai + fills the link when a
  file appears. It looks after the current year AND last year while last
  year still has work (`perluDiproses_`: an unfinished task or an awam tick
  not yet matched), so a December programme's January deadline is not
  dropped on 1 January; the Tugasan tab of the current year shows a note
  "Tahun N masih ada n tugasan lewat" with a button to that year. It skips programmes no longer in `kpi-{year}/q4` (read
  only; unreadable q4 stops the run before any email). It writes ONLY `tugasan/{year}` (PATCH `programs` with an
  `updateTime` precondition, so an admin save mid-run wins and nothing is
  emailed), `tugasan/robot` `{ lastRun, ok, mesej }` and a ROBOT_TUGASAN
  audit entry; IAM access bypasses rules, so `assertLaluanTugasan_` guards
  paths. State lives under `robot` on the programme / task; `saveProgramTugasan`
  (`keepRobotState`) carries it over because the form never shows it.
  Script property MOD_UJI=YA = log only; real runs log folders created /
  shared and the save. Tested by `node tests/robot.test.js`
  (fake Firestore REST / Drive / Mail; also in CI). The owner installs it by
  hand. Installed 16/11/2026 in the owner's project "Robot Tugasan
  Dokumen" and verified live end to end (Firestore read + write via the
  script's OAuth token with X-Goog-User-Project, Drive folders + sharing,
  assignment email, file -> Selesai), with fahman@ added
  as Editor of the Firebase project (owned by the owner's personal Gmail:
  a continuity risk, suggest a second Owner from the unit).

## Ideas not done yet
- Restore from the downloaded JSON backup file (needs careful design, it
  writes; single deleted records are covered by "Pulihkan" above).
- Two icon libraries load in full (Font Awesome + Phosphor).
- Audit log filter by year would need a Firestore composite index.
