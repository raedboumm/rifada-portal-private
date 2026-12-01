# Decisions log

Small and medium decisions taken during the build, with the reason. Newest at the bottom of each phase.

## Phase 1a — Foundation

**D-001 Versions (checked 2026-10-21 against npm and official docs).**
Next.js 16.4.2, React 19.3, Better Auth 1.7.12, Tailwind CSS 4.3.3, Prisma 7.10.1, TypeScript 6.0.3,
ESLint 9.39 with eslint-config-next 16.4.2, Vitest 5.0.5, Playwright 1.64.1, Zod 4.6.
- Prisma: the npm `latest` tag points to `8.0.0-rc.24`, a release candidate with a completely new
  API (contracts instead of `schema.prisma`, no `PrismaClient`). Better Auth's Prisma adapter supports
  Prisma 5–7 only. We use the latest **stable** line, 7.10.1, following its current conventions:
  `prisma-client` generator with explicit `output`, `prisma.config.ts` holding the datasource URL and
  seed command, `@prisma/adapter-pg` driver adapter, ESM.
- TypeScript: 7.0 is the native (Go) compiler and no longer ships the JavaScript compiler API;
  typescript-eslint requires `<6.1`, and Next.js needs an experimental flag for TS 7. We use 6.0.3.
- Next.js 16: `middleware.ts` is deprecated and renamed `proxy.ts` (Node.js runtime by default); we
  use `src/proxy.ts`. The 16.4 starter enables Cache Components and Partial Prefetching; we keep both
  and place every session read behind `<Suspense>`. `forbidden()` is still experimental, so area
  layouts render the permission-denied state themselves and the proxy answers HTTP 403.
- ESLint 9 rather than 10: the Next.js 16.4 starter pins `eslint@^9`.

**D-002 npm instead of pnpm.** pnpm is not installed on the development machine and Corepack would
need administrator rights to enable it. npm with a lockfile gives the same reproducibility here.

**D-003 Better Auth specifics.**
- Better Auth requires an email per user. Accounts created without one get
  `<username>@no-email.invalid` (reserved TLD, never deliverable). Password reset by email is
  only possible once a real email is recorded; the dev email service logs the link to the console.
- Accounts are created by writing the `users` row plus a `credential` account directly
  (`src/server/auth/users.ts`), because public sign-up is disabled.
- Disabled endpoints: sign-up, username availability (prevents enumeration), update-user,
  change-email, delete-user, set-password, social linking. Profile changes will go through the portal's
  own audited actions.
- Rate limits: sign-in 5/min per IP, password reset request 3/5 min, reset 5/5 min, change 5/5 min,
  mock Nafath 5/min. Server actions that call `auth.api` directly also use an in-memory limiter
  (`src/server/services/rate-limit.ts`), because direct API calls bypass Better Auth's HTTP limiter.
  In-memory storage suits the single-instance local deployment; use a shared store before scaling out.
- Sessions last 8 hours, refreshed hourly. A `session.create.before` hook refuses sessions to
  deactivated accounts for every sign-in method; the proxy and `getCurrentUser()` also re-check
  `isActive`, so deactivation takes effect on the next request.
- `revokeSessionsOnPasswordReset` is on; changing a password revokes other sessions.
- Password policy: at least 10 characters with a Latin letter and a digit; argon2id (19 MiB, t=2, p=1).

**D-004 Mock Nafath.** Implemented as a Better Auth plugin (`src/server/identity/nafath-mock-plugin.ts`,
marked MOCK) so the session is created by Better Auth itself. `start` stores a two-minute transaction
(random two-digit code) in the verifications table and reveals nothing about whether an account
exists; `complete` consumes it once and signs in the active account whose optional `nationalId`
matches. The UI shows a visible "بيئة محاكاة" notice. A real provider implements `IdentityProvider`.

**D-005 Route protection layers.** Proxy (session + role area, 403 via rewrite to `/forbidden`) →
area layout guard → scoped queries and `can()` in every action. The proxy only queries the database
when a session cookie is present on a protected path or `/login`.

**D-006 Theme persistence uses localStorage**, applied by an inline script before first paint (the
pattern from the Next.js "preventing flash before hydration" guide). A cookie would force every page,
including the public ones, to render dynamically under Cache Components.

**D-007 Dates and digits.** All formatting uses `Intl` with the `islamic-umalqura` calendar and
`arab` numbering system in the `Asia/Riyadh` time zone, so server and browser output match exactly.
The Arabic-Indic zero renders as «٠», which is the correct glyph.

**D-008 Fonts.** IBM Plex Sans Arabic (400–700) and Noto Kufi Arabic (500–700), Arabic and Latin
subsets only, self-hosted from `@fontsource` 5.3.0 files in `public/fonts` with an `@font-face` file
(`src/styles/fonts.css`). Plain `@font-face` rather than `next/font/local` so the same files and
unicode ranges can be reused by the PDF renderer in Phase 6. Licences (SIL OFL) are kept next to the files.

**D-009 Brand tokens.** Sampled from the logo and strategy document: green `#387868`/`#2F6B5C`, deep
green `#24473B`, gold `#A88830`/`#BFA457`, ivory `#FBF9F3`. Primary actions use green-700 `#275A4D`
(7.9:1 on white). Gold-500 on white is only 3.4:1, so gold is used for rules, borders, focus rings
(gold-600) and large display; gold text uses gold-700 (5.6:1). `npm run contrast` checks 22 pairs in
both themes.

**D-010 Logo.** One config file, `src/config/brand.ts`. Light surfaces use the colour PNG; dark mode
and deep-green surfaces use the white @4x PNG. Images are never recoloured.

**D-011 Database for tests.** A second database, `<name>_test`, is created by the Postgres init script.
The test runner applies migrations to it and truncates tables between tests; it refuses to run if the
test URL equals the development URL. Postgres is exposed on port 5433 to avoid clashing with local
database servers.

**D-012 Development accounts.** `npm run db:seed:dev-users` creates one account per non-admin role,
with the password from `DEV_USERS_PASSWORD` in `.env`. They and their association are flagged
`isDemo` so the Phase 7 demo wipe removes them. The super admin comes only from `SEED_ADMIN_*`.

**D-013 Request statuses.** Seeded as data with stable keys (`DRAFT` … `REJECTED`) that the workflow
engine relies on; names are editable. Transitions are data too; transitions with no roles are
system-only (completeness check, automatic move to review). The super admin is not part of review.

**D-014 Second migration.** Prisma 7 refuses `migrate reset` without explicit user consent, so the
removal of the unused `displayUsername` column is a small second migration instead of a rewritten
initial one.

**D-015 Public home page (foundation version).** Phase 1a ships only the hero and login entry; the
full page is Phase 5. No figures are shown.

## Design lab (between Phase 1a and 1b)

**D-016 Design lab route.** `/dev/design-lab` compared three visual directions (the lab and its
notes are not part of the public repository; private material, see docs/ONBOARDING.md). It exists only in development: `src/proxy.ts` answers 404 for `/dev/*` in
production before rendering, and the pages call `notFound()` as a second guard. Verified with
`next build` + `next start`: 404 with no lab content in the body. Its illustrative data is
hard-coded in the lab and never reaches the database.

**D-017 Zero glyph.** Noto Kufi Arabic draws the Arabic-Indic zero as a diamond; IBM Plex Sans
Arabic draws the correct round ٠. Figures must use Plex; headings use a combined face with Kufi
letters and Plex digits. To be applied to the real app with the chosen direction.

**D-018 Reference numbers and bidi.** Arabic-Indic digit groups separated by hyphens are reordered
even inside an LTR span; references render in `<bdi dir="ltr">` with the hyphens wrapped in
left-to-right marks. To be applied to the real app with the chosen direction.

**D-019 UI rules script** ignores comment lines when checking for physical-direction utilities
(prose such as "right-to-left" was a false positive).

## Design application, stop 1

**D-020 Cairo and tabular digits.** Cairo 3.13 (via @fontsource-variable/cairo 5.3.0, Arabic and
Latin subsets, variable weight) replaces IBM Plex Sans Arabic and Noto Kufi Arabic in the app; the
lab keeps its own copies. Cairo's Arabic-Indic digits are proportional (250 to 678 units wide) and
the font has no `tnum` feature, so `font-variant-numeric` cannot align them. With the owner's
approval a digits-only face, "Cairo Tabular Digits", is derived from Cairo by
`scripts/fonts/build_tabular_digits.py` (fontTools): static instances at 400/500/600/700, every
digit on one common width with its ink centred, separators unchanged. The first build used the
widest digit's width (678 units at 400), which left ١ and ٠ floating apart in times such as ٤:١١ م
and years such as ٢٠٢٦; after the owner's review the common width was tightened to 486 units at
400 (0.80 of the widest ink plus side bearings), condensing only ٣ ٥ ٧ ٨ horizontally by 13 to 22%.
Composite Extended Arabic-Indic digits are flattened first so each digit can be reshaped. It is stacked before Cairo
with `unicode-range`; `next/font/local` fallback metrics are disabled on the first two faces so a
system fallback can never take Arabic glyphs first. Cairo is OFL with no Reserved Font Name; the
derived face has its own name and stays under the OFL. Approved by the owner after reviewing
the lab's digits specimen. In stop 2 the zero glyph was also replaced: Cairo's ٠ is a small square
that read as an empty or missing glyph at figure sizes, so the derived face draws a filled round
dot (about 1.9 times the width of Cairo's square, centred in the digit cell). Correction to D-017: IBM Plex Sans Arabic's Arabic-Indic digits are also proportional.

**D-021 Tokens.** Direction C's lab values became the app tokens (`src/styles/tokens.css`), with
app aliases kept for existing utilities (`success`, `danger`, ...). Every radius step is 2px.
`npm run contrast` checks 67 pairs per theme plus the chart palette's minimum CIE76 difference
(15) under simulated protanopia and deuteranopia (Machado 2009). Terracotta and sand were tuned
(light `#923f26`; dark `#bb7650` / `#c2b388`) to pass.

**D-022 Band fade.** The band's soft edge is a CSS mask (`.band-fade`) on the band itself, so the
green and the pattern dissolve together; a separate gradient strip left a hard line where the
pattern ended.

**D-023 Auth route group.** Login, forgot password, reset password and the forced password change
moved into `src/app/(auth)` (no public header) to use the split layout. URLs are unchanged.

**D-024 Navigation items for later phases** are listed per role but rendered as unavailable
(`aria-disabled`, not links) until their phase ships, instead of linking to missing pages.

**D-025 Notices.** `<Alert>` is a plain surface with a coloured side rule and icon; tinted
backgrounds were dropped because amber and brown tints turn muddy in dark mode.

## Design application, stop 2

**D-026 Dashboard figure definitions** (`src/server/services/dashboard.ts`, tested in
`tests/integration/dashboard.test.ts`). All figures use `scopeRequests`.
- Staff totals leave drafts out (unsubmitted work belongs to the association); the association
  dashboard shows its own drafts as a caption.
- Open = submitted, completeness check, under review, returned. Overdue = submitted, completeness
  check or under review with `slaDueAt` in the past (returned requests wait on the association, and
  the SLA restarts on resubmission). Unassigned = open with no supervisor.
- Average handling = mean calendar days from submission to decision (working days arrive with the
  Phase 4 SLA logic); approval rate = approved / (approved + rejected). Both render «—» with a
  caption when nothing has been decided.
- Monthly figures bucket `submittedAt` by Umm al-Qura month in Asia/Riyadh time.
- **Open item for Phase 3:** `scopeRequests` currently lets supervisors (within their programs) and
  the unit manager read associations' drafts. The dashboards never display them to staff, but the
  requests list and detail must exclude drafts from staff scope. Not changed in the design stop,
  which may not alter data access.

## Phase 1b — Taxonomy extraction

**D-027 Extraction method.** The 11 initiative tables in the strategy outline (private PDF; pages 18, 20,
21, 23, 24, 25, 27, 29, 31, 32, 34) are raster images. Each was read twice:
- Reading A: automated pixel analysis of the extracted 3530px images (table grid from the dark rule
  lines, share of checkbox colour per cell). Every cell came out either empty (0) or clearly
  checked (about 0.3); no cell fell between.
- Reading B: visual reading of enlarged crops of the objective columns, row by row.
- The two readings agree on all 1,001 cells (143 initiatives x 7 objectives): 670 links, no
  uncertain cell. `uncertainObjectives` stays in the seed format so a later correction can mark one.
  Reading B was done after Reading A had run, so the two are not fully blind to each other; Reading
  A is fully automatic and independent of any visual judgement.
- Initiative names were transcribed from the images and checked a second time by rendering each
  transcription under its source row. Program goals come from the numbered goal tables of the same
  pages; the poster text layer of the programs overview (private PDF) was used only as a word check (the
  poster lists fewer goals for programs 3 and 7 and words some differently; the strategy document
  wins). Goal counts: 12 / 13 / 19 / 7 / 17 / 5 / 6.

**D-028 Taxonomy seed** (`prisma/seed/taxonomy.json`, loaded by `prisma/seed/taxonomy.ts` from
`npm run db:seed`). Create-only and idempotent: existing programs, goals and initiatives are never
updated, so Phase 2 edits survive a re-seed. The JSON keeps per initiative the source page, the
objective numbers, the original wording where a typo was fixed (`sourceText`) and the merged rows of
program 1, initiative 2 (`mergedRows`). The schema has no source-page column; the review page reads
pages from the JSON and compares the database with it (`differsFromSource`).

**D-029 Accepted ambiguity defaults applied.** Program 6 is shown as «برنامج الحسبة والتوعية
الميدانية» with the long PDF name in `officialName`; its numbering keeps the gap at 25 (1–24, 26–28;
noted in `numberingNote`); program 1 initiative 2 is one initiative «تطبيق الحرمين الشريفين (ويشمل
نسخة الواقع الافتراضي VR)»; same-name initiatives (P6/23 and P7/4 «تبيان ودلالة»; P4/10 and P6/26
«منتخبات موشن جرافيكس من فتاوى إجابة السائلين») are separate records.

**D-030 Spacing typos fixed in initiative names** (21; nothing else in the wording was changed —
trailing full stops and colons in the source are kept and listed in `docs/COPY-REVIEW.md`):

| Program / initiative | Source | Stored |
|---|---|---|
| 1 / 3 | مركز أذان و تلاوات الحرمين الشريفين | مركز أذان وتلاوات الحرمين الشريفين |
| 2 / 2 | منصة وتطبيق حرمين الإثر ائية لتعليم العلوم الشرعية | منصة وتطبيق حرمين الإثرائية لتعليم العلوم الشرعية |
| 2 / 12 | إعداد محتوىاللوحات الإرشادية العلمية المتغيرة | إعداد محتوى اللوحات الإرشادية العلمية المتغيرة |
| 2 / 21 | مشروع توعية الجاليات العاملة بمشاريع المسجد الحرام (المحاضرات والدروس  العلمية) | مشروع توعية الجاليات العاملة بمشاريع المسجد الحرام (المحاضرات والدروس العلمية) |
| 3 / 18 | برودكاست قصص من الحر مين | برودكاست قصص من الحرمين |
| 3 / 19 | الحقيبة القر آنية | الحقيبة القرآنية |
| 3 / 20 | اقتباسات وفو ائد من دروس أصحاب المعالي والفضيلة مدرسي المسجد الحرام | اقتباسات وفوائد من دروس أصحاب المعالي والفضيلة مدرسي المسجد الحرام |
| 4 / 10 | منتخبات موشن جر افيكس من فتاوى إجابة السائلين | منتخبات موشن جرافيكس من فتاوى إجابة السائلين |
| 4 / 11 | دليل المر اكز استشارية يحال إليها السائلون | دليل المراكز استشارية يحال إليها السائلون |
| 4 / 14 | بوت على التليجرام والو اتس اب للأسئلة المتكررة | بوت على التليجرام والواتس اب للأسئلة المتكررة |
| 4 / 15 | مستشارين متخصصين في الجو انب الإيمانية والتربوية والسلوكية | مستشارين متخصصين في الجوانب الإيمانية والتربوية والسلوكية |
| 5 / 2 | برمجة وتطوير نظام إدارة الحلقات القر آنية بالمسجد الحرام | برمجة وتطوير نظام إدارة الحلقات القرآنية بالمسجد الحرام |
| 5 / 3 | حلقات تحفيظ القرآن الكريم للقاصدين والز ائرين، وتصحيح تلاوتهم، وتأهيل المتسابقين للمسابقات القر آنية. | حلقات تحفيظ القرآن الكريم للقاصدين والزائرين، وتصحيح تلاوتهم، وتأهيل المتسابقين للمسابقات القرآنية. |
| 5 / 9 | البرنامج القر آني المكثف لحفظ القرآن الكريم وتلاوته في رحاب المسجد الحرام | البرنامج القرآني المكثف لحفظ القرآن الكريم وتلاوته في رحاب المسجد الحرام |
| 6 / 1 | المعرض التوعوي الإثر ائي | المعرض التوعوي الإثرائي |
| 6 / 3 | الحملات التوعوية الإرشادية باللغات (كتيبات إلكترونية وموشن جر افيكس) | الحملات التوعوية الإرشادية باللغات (كتيبات إلكترونية وموشن جرافيكس) |
| 6 / 5 | "تواصل"الموسم الثاني | "تواصل" الموسم الثاني |
| 6 / 10 | صلوا كما ر أيتموني أصلي | صلوا كما رأيتموني أصلي |
| 6 / 11 | المشاركة بالمعارض في المسجد الحرام وخارجه (بمصحف بر ايل) | المشاركة بالمعارض في المسجد الحرام وخارجه (بمصحف برايل) |
| 6 / 26 | منتخبات موشن جر افيكس من فتاوى إجابة السائلين | منتخبات موشن جرافيكس من فتاوى إجابة السائلين |
| 7 / 12 | محتسبو ن | محتسبون |

In goal 4 of program 6 an unmatched closing quotation mark after «والعمرة» was dropped. Spaces that
the PDF text layer inserts after tanwin (e.g. «مرجعً ا») are extraction artefacts, not source typos,
and were removed.

**D-031 Review page and taxonomy view.** `/admin/taxonomy` (read-only, program list plus the
selected program's goals and initiative grid) and `/admin/taxonomy/review` (super admin only,
printable). Both loaders check permissions themselves (`taxonomy.read`, and `admin.access` for the
review), on top of the admin area guard. The program selector reads `searchParams`, so that part
streams behind its own Suspense boundary.

**D-032 Print.** Dark tokens now apply under `@media screen` only, so printed pages always use the
light palette. The app navigation and the green band carry `data-print="hide"`; print uses A4
landscape. Phase 6 reports reuse this.

**D-033 Development super admin for screenshots.** The seeded admin still has its first-login
password change pending, which only the owner should complete. For local screenshots a
`dev.admin` super admin (flagged `isDemo`, password from `DEV_USERS_PASSWORD`) was created in the
development database by a one-off script, not by committed code. It is removed with demo data or
can be deleted on request.

## Phase 2a, stop 1 — Users, associations, settings, audit log

Architecture answers from the owner (2026-10-24) are D-034 to D-036; the rest are small decisions
taken during the build.

**D-034 One-time passwords.** Creating a user, creating an association with its officer, and the
admin password reset generate a temporary password (`src/server/auth/temp-password.ts`: 14
characters from a 55-symbol alphabet without look-alikes such as 0/O and 1/l/I, about 80 bits, always
a Latin letter and a digit). It is returned **only in the server action's response**, held in the
client component's state and shown once with one copy button (`<OneTimeSecret>`). It is never stored
in plaintext (argon2id hash only), logged, audited, cached or put in a URL; refreshing or leaving the
page loses it, and «إنشاء حساب آخر» reloads the page so the value leaves memory. Accounts keep
`mustChangePassword` on. A reset also revokes every session of the account.

**D-035 Association deactivation cascades to the officer.** Deactivating an association deactivates
its officer account and deletes their sessions in the same transaction, with an audit entry for each.
Reactivating the association does not reactivate the officer; the admin does that on the user page,
and an officer cannot be reactivated while their association is inactive.

**D-036 CSV import (stop 2, approved, not built yet).** `csv-parse` (`csv-parse/sync`) on the
server; strict UTF-8 decoding with or without BOM; comma or semicolon detected from the header row;
stateless preview and confirm (the browser re-sends the same file, the server checks its SHA-256 and
re-validates every row before importing the valid ones in one transaction); blank officer usernames
generated from a short random id; a recovery message when a commit succeeded but its response was
lost. Not started until the owner says so.

**D-037 Account rules** (`src/server/services/admin/users.ts`, tested in
`tests/integration/admin-users.test.ts`).
- An admin cannot change their own role, deactivate themselves or reset their own password from the
  admin screen (they use «تغيير كلمة المرور»).
- The last active super admin cannot be deactivated or moved to another role.
- An officer account stays an officer and a staff account stays staff: converting either way is
  refused (deactivate and create a new account instead), so «one officer per association» can never
  be broken by a role change. Staff roles can change among themselves; leaving the supervisor role
  removes the program assignments.
- An officer is linked to exactly one active association with no other officer; the unique
  `users.associationId` column is the database backstop.
- Supervisors need at least one of the active programs.
- Account and association writes take one transaction lock (a Postgres advisory lock until D-157,
  now the `admin` row of `app_locks`), so the last-super-admin and one-officer checks cannot race. These
  writes are rare, so serialising them costs nothing noticeable.

**D-038 Usernames** are lowercase Latin letters, digits, «.» and «_», 3 to 40 characters, starting
with a letter or digit. This is Better Auth's username-plugin character set; a hyphen, which the
first draft allowed, would have created accounts that cannot sign in (caught by the integration
tests).

**D-039 Association fields.** Name and contact name are required; contact email, contact phone,
licence number, city, region and classification are optional (approved change 10; email and phone
made optional at the owner's review of stop 1). Optional values are still validated when given, and
empty ones are stored as null. A licence number is unique when set. Arabic-Indic digits typed in
phone or licence numbers are stored as ASCII digits and displayed as Arabic-Indic. Contact details
belong to the association record and are independent of the officer account's own email and phone.

**D-040 Audit snapshots** are built from explicit field lists (`userSnapshot`,
`associationSnapshot`, `{ key, value }` for settings) and pass through `redactSecrets()` in
`audit()`, which drops any key matching password/hash/token/secret at any depth (the
`mustChangePassword` flag is allowed). A user's placeholder email is recorded as null. Tests check
every audit row for generated passwords, the test password, argon2 strings and stored hashes. No
code path updates or deletes audit rows; a unit test scans `src`, `prisma` and `scripts` for one.
Saves that change nothing write no audit entry.

**D-041 Lists.** Search, filters, sort and page live in the URL (`src/lib/list-params.ts`) and are
submitted by a plain GET form (`<ListToolbar>`), so lists render on the server and work without
JavaScript; unknown values fall back to defaults. 20 rows per page (audit log: 50). Long forms submit
through `onSubmit` (`useActionForm`) instead of `<form action>`, because React resets a form after an
action and the admin would lose what they typed when the server refuses a value.

**D-042 Association registry access.** The list and detail loaders accept only roles whose
`associations.read` scope is `all` (super admin; unit manager read-only). The supervisor's
«associations I supervise» and the officer's «association profile» are later-phase screens and stay
unavailable in the navigation. Request counts on the association page leave drafts out (D-026).

**D-043 Settings.** `bulk.maxItems` (default 25) joins the settings. Limits: SLA 1 to 60 working
days, upload size 1 to 100 MB, bulk maximum 1 to 100, at least one upload group among PDF, Word,
Excel and images (video is not offered). Only changed keys are written and audited, each with before
and after; upload groups are stored in a fixed order so reordering is not a change. `demo.enabled`
is not editable here (Phase 7). The CSV maximum-rows setting arrives with stop 2.

**D-044 Audit date filters** are Riyadh calendar days (UTC+3, no daylight saving time): «from»
starts at 00:00 Riyadh, «to» includes the whole day. The date inputs are Gregorian (browser date
pickers); the Hijri equivalent is shown under each, and every row shows Hijri first with Gregorian
and the time.

**D-045 «إنشاء حساب مسؤول» on the association page** (owner's review of stop 1). An active
association without an officer shows a card with this button; it opens the same officer fields as
the «جمعية جديدة» step (`<OfficerFields>`) with the association fixed, and `createAssociationOfficer`
applies the same rules and audit as every other account creation (one officer per active
association, unique username and email, one-time password, `mustChangePassword`). The card stays
mounted when the page refreshes after creation, so the temporary password remains on screen until
the admin leaves the page. An inactive association must be reactivated first.

**D-046 Development database cleanup and the audit log.** `audit_logs.actorId` is `ON DELETE SET
NULL`, so deleting a user who performed audited actions would rewrite those audit rows. Test
accounts that acted are therefore deactivated (sessions removed) and left flagged `isDemo` instead
of deleted; the Phase 7 demo wipe must handle them the same way (or keep audit rows by design).

## Phase 2b, stop 1 — Taxonomy and requirements editors

Owner's answers (2026-10-24) are D-047 to D-053; the rest are small decisions taken during the build.

**D-047 Additive migration** `20261024125303_taxonomy_source_notes`: nullable `sourceNote` on
`programs`, `program_goals` and `strategic_objectives`, nullable `archivedAt` on `program_goals`. No
data change. Created with `prisma migrate dev --create-only`, inspected, applied with
`prisma migrate deploy` (which never resets); the development database was not reset.

**D-048 Original wording.** When a program name, goal text, initiative name or objective title is
first changed, «النص الأصلي قبل التعديل: «…»» is appended to the record's `sourceNote`
(`src/lib/original-wording.ts`). A note that already records an original (the Phase 1b typo notes)
is never touched again, so the source document's wording is never lost. The audit log also keeps the
full before/after.

**D-049 Requirement copy replaces all.** «نسخ المتطلبات إلى مبادرات أخرى» makes every target identical
to the source. The preview lists per target what is removed, overwritten (same key, different
content), unchanged and added; the server recomputes the targets on confirmation (archived
initiatives and the source are always excluded), replaces in one transaction and writes one
`requirements.copied` audit entry per target with the full before and after lists. An exact copy
includes attachment requirements whose type was archived later, since the targets must match.

**D-050 Two states.** «موقوف» (`isActive = false`): still listed everywhere, no new requests (enforced
in Phase 3). «مؤرشف» (`archivedAt`): retired, hidden from the request form, public pages and the
general taxonomy view, shown in the editors under the «مؤرشف/مؤرشفة» filter with a muted row and a
status mark, restorable. Nothing in the taxonomy is ever hard-deleted; a unit test scans `src/` for
delete calls on programs, goals, initiatives, objectives and attachment types.

**D-051 Keys are immutable.** Requirement keys and attachment-type keys are typed once at creation
and never accepted by an update (the update schemas omit them and the forms show them read-only).
Keys share one space per initiative (the database's `(initiativeId, key)` unique index); an
attachment requirement takes its type's key, so a type is required at most once per initiative.
Label, type, options, order and the required flag stay editable; changing a field's type away from
«قائمة اختيار» clears its options.

**D-052 Derived availability.** Pausing or archiving a program hides it and all its initiatives from
the request form and public pages without changing the initiatives' own flags
(`availableProgramWhere` and `availableInitiativeWhere` in `src/server/services/taxonomy.ts`);
reactivating or restoring the program brings them back as they were. The confirmation dialog states
how many initiatives are affected. `getTaxonomy()` applies it by default; the extraction review
passes `includePaused` so a paused program is not reported as missing. Paused initiatives (on their
own) stay visible.

**D-053 Strategic objectives** are edited (title and description) but never created or archived:
the 7-column matrix and the 7-checkbox editor are built on them. Linking is validated against the
existing objectives.

**D-054 Removing a requirement is allowed.** Requirements are not referenced by other rows: requests
will store values by requirement key (Phase 3 scope), so a removed requirement leaves submitted
data intact. Removal asks for confirmation and is audited with the full before value. Requirements
of an archived initiative are read-only until it is restored.

**D-055 Navigation.** Everything stays under «البرامج والمبادرات» (no new top-navigation items): a
section row (programs, objectives, attachment types, extraction review) and tabs on the program page
(initiatives, objective matrix, goals, data) and the initiative page (requirements, objective links,
data). Tabs are links (`?tab=`), so they are server-rendered and shareable. The unit manager's
«البرامج والمبادرات» is now active with read-only versions (`/manager/taxonomy`): programs, goals,
initiatives, matrix, objectives and requirements, archived records hidden.

**D-056 Attachment types.** Seeded create-only from `prisma/seed/attachment-types.json` (five
placeholder names, listed in `docs/COPY-REVIEW.md` for confirmation). At upload (Phase 3) the
accepted files are the type's groups intersected with `uploads.allowedGroups`; the editors flag a
type group that the settings currently disallow. Archived types stay on existing requirements,
marked, and are not offered for new ones.

**D-057 Validation details.** Field keys: `^[a-z][a-z0-9_]{1,39}$`, not one of the general request
fields (`title, description, targetAudience, location, startDate, endDate`, compared
case-insensitively). Select lists: 1 to 30 unique non-empty options, blank lines ignored. Program
numbers 1 to 99 and initiative numbers 1 to 999 (unique per program, also on renumbering);
Arabic-Indic digits are accepted in number fields. Goals are ordered by their number; moving a goal
swaps numbers through a temporary value inside the transaction.

**D-058 Wording slips.** The 10 entries of COPY-REVIEW «Taxonomy source wording» (11 initiatives)
are listed in `src/lib/wording-review.ts` and shown on `/admin/taxonomy` with an «تعديل» link to each
initiative; the edit form shows the note beside the name. An entry counts as resolved once the stored
name differs from the listed text. None was changed by the build.

## Phase 2b, stop 2 — Statuses, transitions and templates

Owner's answers (2026-10-24) are D-059 to D-064; D-065 onward are small decisions.

**D-059 Automatic transitions.** Additive migration `20261024150000_status_transitions_automatic`
(`isAutomatic BOOLEAN NOT NULL DEFAULT false`). An automatic transition has no roles and is never
triggered by a user (`canTriggerTransition` in `src/lib/workflow.ts`); a manual one needs at least
one role among association officer, supervisor and unit manager (the super admin is not part of
review, D-013). The seed sets the flag once on the three role-less default transitions (SUBMITTED →
COMPLETENESS_CHECK, COMPLETENESS_CHECK → UNDER_REVIEW, COMPLETENESS_CHECK → DRAFT) and never on a
row an admin has given roles.

**D-060 Fixed seven statuses.** No status is created or deleted; names, colours and order are
editable; keys and the terminal flag are not accepted by any action. Every transition change is
validated against the whole lifecycle inside the transaction (`validateLifecycle`): nothing leaves a
terminal status, every non-terminal status reaches a terminal one, no duplicates or self loops,
automatic ⇔ no roles. A transition (a rule, not a status) may be removed only when the remaining
lifecycle still passes; removals are audited with the full before value.

**D-061 Template file history.** Additive migration `20261024150100_template_files`: table
`template_files` (version, opaque storage key, original name, MIME, size, SHA-256, uploader, time)
plus nullable `templates.sha256` and `templates.currentFileId`. `templates` keeps the current file's
columns. Replacing a file adds a version; earlier files stay on disk and in the table, downloadable
by the super admin only. Both migrations were generated read-only with `prisma migrate diff` (the
interactive `migrate dev --create-only` stopped at a confirmation about the new unique index on an
empty table), split by hand, shown to the owner, and applied with `prisma migrate deploy` after the
owner's OK; `migrate status` then reported the schema up to date and a final diff was empty.

**D-062 Upload route and file types.** Files are streamed by a route handler
(`POST /api/admin/template-uploads`: raw body, URI-encoded name in `x-file-name`, same-origin check,
super admin only) into staging with a byte counter, so memory stays flat up to the settings limit.
Accepted: pdf, docx, xlsx, png, jpg/jpeg, webp only (owner): legacy .doc/.xls, every macro-enabled
format, SVG, HTML and video are refused. Each upload must pass all of: allowed extension, no second
known extension in the name («x.php.pdf»), declared MIME type for that extension, real content
detected by `file-type` equal to the extension (so DOCM content, a renamed ZIP or an EXE named .pdf
is refused), settings group (`word` ⇒ docx, `excel` ⇒ xlsx) and size. Names are cleaned (no folders,
control or bidi-override characters, at most 150 characters) and kept only as metadata.

**D-063 Storage.** `StorageService` with a local-disk implementation on `STORAGE_DIR` (default
`./storage`, git-ignored; refused inside `public/`). Keys are `templates/<32 random hex>` or
`staging/<32 random hex>` with no extension; every path goes through `resolveKey()`, which accepts
only that pattern and checks the resolved path stays inside the root. Files are served only by
`GET /api/templates/[id]/download`: always `Content-Disposition: attachment` (owner: no inline
exception) with an ASCII fallback and the Arabic name in `filename*`, `X-Content-Type-Options:
nosniff`, `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer`; no CSP sandbox header
since nothing is rendered inline. Published, non-archived templates for any signed-in user;
unpublished, archived and earlier versions for the super admin; 404 otherwise.

**D-064 Staged uploads belong to their uploader.** A JSON sidecar next to the staged file records the
uploader, session, time, cleaned name, type, size and SHA-256 (no schema change). A staged upload is
consumed by an atomic rename into its permanent area, so it can be used once; only by the same
user; and only within one hour (expired files are removed when found and on every new upload). Every
refusal gives the same message, so upload ids reveal nothing. If saving the template fails after the
file moved, the moved file is removed again.

**D-065 Templates.** Created unpublished; publishing is a separate confirmed step. Archiving also
unpublishes; restoring leaves the template unpublished. An initiative chosen without a program sets
the program to the initiative's own; with a program it must belong to it; archived programs,
initiatives and attachment types cannot be chosen. Audit snapshots carry the file's name, size,
SHA-256 and version, never storage keys.

**D-066 Placement.** Super admin: «النماذج» in the «البرامج والمبادرات» section row; «حالات
الطلبات» as a tab of «الإعدادات» (`/admin/settings/statuses`). Unit manager: read-only «النماذج» and
«دورة حياة الطلب» in its «البرامج والمبادرات» row. Officer: «المستندات» (`/association/documents`)
lists published templates. Supervisor: a new «النماذج» item (`/supervisor/templates`). New
permissions `statuses.read` (super admin, unit manager) and `templates.read` (all four roles;
published templates are shared reference documents, not program-scoped).

**D-067 `file-type` 22.1.1** (released 2026-09-17), pinned exactly. 22.2.0 (2026-10-14) was the latest
but only ten days old at install time; 22.1.1 is the most recent release that had been out for
several weeks. It requires Node.js 22 or later (the project requires 24.11).

**D-068 Status colours** are the six status tones (neutral, info, review, warn, ok, bad) chosen in
the editor as dot swatches. The Phase 1a seed stored other tokens (`primary`, `warning`, `success`,
`danger`); they are read as review, warn, ok and bad (`statusTone`), and replaced when a status is
saved. The lifecycle diagram is an inline SVG on fixed positions for the seven statuses; automatic
transitions are drawn thinner and lighter (DESIGN.md forbids dashed lines) and the transitions table
carries the same information for assistive technology.

**D-069 Owner's review of stop 2.**
- *Mixed Arabic and Latin text.* A «و» written against a Latin word («وWord») is moved across the
  word by the bidi algorithm and read as a stray «g». Every Latin term inside Arabic text goes
  through `ltr()` (a left-to-right isolate, U+2066 … U+2069) and lists through `arabicList()` (Arabic
  comma, no glued «و»), both in `src/lib/format.ts`. The upload labels and `ALLOWED_FILE_TYPES_TEXT`
  in `src/lib/validation/settings.ts` are the single source for the settings page, attachment types,
  requirements, upload help and refusals. `scripts/check-ui-rules.mjs` (part of `npm run lint`)
  refuses an Arabic letter touching a Latin one; `tests/unit/bidi-text.test.ts` checks the texts.
- *Identical replacement.* Replacing a template's file with the same bytes as the current version
  (same SHA-256) is refused and no version is created; the committed copy is removed. An identical
  file to an older version is accepted, since it restores that content as a new version.
- *Empty list.* The super admin's empty templates list offers «نموذج جديد».
- The shared `<Alert>` coloured all four borders; it now colours only the side rule (DESIGN.md).

## Phase 3 — Requests core

Owner's answers at plan approval (2026-10-25) are D-070 to D-078; later entries are small decisions
taken during the build. Work happens on the local branch `phase-3`, one commit per milestone, merged
only after the owner's approval.

**D-070 Who decides.** Only the request's assigned supervisor and the unit manager approve, return
or reject. Other supervisors of the program read the request, comment and write internal notes, but
get no decision panel, row actions or selectable rows. An unassigned request under review can be
decided only by the unit manager. Enforced in the service on top of `requests.review`.

**D-071 Super admin and requests.** Read-only access to submitted requests: no decisions, comments
or assignment, no top-navigation item. Reached through `/admin/requests`, linked from the
association page and from audit-log entries. Every time the super admin opens a submitted request
or downloads one of its files, an audit entry is written (`request.viewed_by_admin`,
`request.file_downloaded_by_admin`) and shown in the request's audit trail. Drafts are never visible.

**D-072 Audit trail on the request page** is shown to the super admin and the unit manager only
(new permission `requests.auditTrail`), never to supervisors or officers.

**D-073 Discarding a draft.** A request that has never been submitted (`referenceNo IS NULL`) can be
deleted by its association: the row, its attachments, versions and completeness results are deleted
in one transaction and the files removed from storage after commit, with one
`request.draft_discarded` audit entry (title, program, initiative, file names and SHA-256; never
storage keys). A request that was ever submitted is never deleted.

**D-074 Upload and download routes.** `POST /api/requests/[id]/uploads` checks, before writing a
byte, that the user may upload to that request (officer: own draft or returned request; staff: a
comment file on a submitted request they can read), then streams into the stop 2 staging pipeline.
A server action commits the staged file to a requirement (new file), an attachment (new version) or
a comment. Files are served only by `GET /api/requests/[id]/files/[versionId]`.

**D-075 Association storage quota.** Setting `uploads.associationQuotaMb` (default 2048 as a
placeholder, range 100 to 51200). Usage is the size of every stored version on the association's
requests, drafts included (deleting a draft frees its space); files attached by staff to comments
are not counted. Checked when a staged file is committed.

**D-076 Virus scanning.** A `MalwareScanner` interface is called by the staging pipeline after the
magic-byte check, for templates and request files. The only implementation is a no-op marked as
such: **files are not virus-scanned today**, and no screen or document may say otherwise. The
Presidency's IT must choose the real scanner before production (ROADMAP «Open items before
production»); a scan-status column arrives with it.

**D-077 Requirements snapshot.** Additive migration adding `requests.requirementsSnapshot` (JSONB,
nullable). Each successful submission stores the initiative's requirements as they stood (key,
label, kind, field type, options, required flag, attachment type key and name). Submitted requests
are displayed and kept against the snapshot, so later edits or removals of requirements never change
or re-check what was submitted; drafts use the live requirements and are checked against them at
submission. Values stay in `customFields` by requirement key.

**D-078 Owner's changes at plan approval.** The «start date is today or later» rule applies only at
the first submission, not on resubmission of a returned request. Staff viewing a returned request
see the notice «قيد التعديل لدى الجمعية — قد يتغير محتوى الطلب قبل إعادة التقديم»: a returned
request stays visible to staff and the officer's in-progress edits are saved on the same request, so
staff see them as they are made.

**D-079 Draft privacy at the source.** `scopeRequests` adds `referenceNo IS NOT NULL`
(`SUBMITTED_ONLY`) to every staff scope (all and programs); `scopeComments` and the supervisor's
`scopeAssociations` inherit it. Only the officer's own-association scope includes drafts. A request
receives its reference number at its first successful submission and keeps it, so a returned
request stays visible to staff. This closes the D-026 open item; the dashboards needed no change.

**D-080 Working days.** `src/lib/working-days.ts`: Sunday to Thursday in Asia/Riyadh (UTC+3, no
daylight saving time), no public-holiday calendar yet. `addWorkingDays(from, n)` returns the end
(23:59:59.999 Riyadh) of the nth working day after the day of `from`; the submission day never
counts, and a weekend submission counts from Sunday.

**D-081 Staged uploads are bound to their context.** The staging sidecar records a context
(`request:<id>` for request and comment files; none for templates) and `consumeUpload` and
`peekUpload` require the same context, so a file staged for one request cannot be attached to
another. `peekUpload` lets a service validate a staged file (type against the requirement) before
consuming it, so a refused form keeps the upload usable. The shared route helpers (same-origin
check, file-name header) moved to `src/server/http/upload-route.ts`. Request files are stored in
the new `attachments/` storage area.

**D-082 Assignment rule** (`src/server/services/requests/assignment.ts`). Among the active
supervisors of the request's program: the fewest open requests (submitted, completeness check, under
review, returned), then the one assigned least recently (latest `AssignmentHistory` row naming them;
never assigned counts as earliest), then the username. A per-program advisory transaction lock makes
simultaneous submissions see each other's load. With nobody available the request stays unassigned,
the active unit managers are notified and the audit log records it; only the unit manager can decide
an unassigned request. On resubmission the current supervisor keeps the request while active and
still on the program. Reassignment (unit manager, reason required) covers open requests only;
drafts are invisible and decided requests are refused.

**D-083 Draft details.** Choosing the program and initiative creates the draft; both are fixed
afterwards (to change, delete the draft and start again). The officer saves with «حفظ المسودة»;
draft saves only check lengths and well-formed dates, and the completeness check decides what is
missing. Initiative values are stored as strings by requirement key; a save writes only keys of the
initiative's current field requirements and keeps stored values of removed ones (shown under «بيانات
أخرى»). Files can be removed only from a draft that was never submitted; a returned request only
receives new files or new versions.

**D-084 Completeness check details** (`src/lib/completeness.ts`, pure). Order: association,
program, initiative, the six general fields, dates, the initiative's fields, then required
attachments. Dates: both required; start not before today in Riyadh at the first submission only
(D-078); end not before start; span at most five years. Number fields accept Western or
Arabic-Indic digits; select values must be one of the options; an optional field is still
type-checked when filled. A required attachment needs at least one file of an accepted type (its
type's groups intersected with the settings). A failed check is persisted (`passed = false`, ranBy
RULES) and leaves the request in its status; a passed check moves it straight on. Resubmission is a
new submission, checked against the requirements as they stand then, and refreshes the snapshot.
`AIService` (`src/server/ai/ai-service.ts`) has only a mock and is not called.

**D-085 Decisions and concurrency.** Each decided request runs in its own transaction: scope
check, status must be under review, decider rule (D-070), the lifecycle data must allow the
transition for the role, then a conditional update (`WHERE status = under review`, and the
supervisor still assigned). A second click, a parallel decision or a reassignment in between
finds zero rows and is reported as skipped. Submission claims the row the same way, so a double
submission yields one reference number and one history. Bulk actions deduplicate ids, refuse more
than `bulk.maxItems` as a whole, and report each skipped request with a reason; requests outside
the user's scope are reported without title or reference.

**D-086 Comments and notifications.** Comments are immutable and threaded by `parentId`; the screen
shows a flat thread. Internal notes need `comments.writeInternal`; a public reply to an internal note
is refused (so the public thread never points at a hidden note), and officer views never carry
parent ids. Audit entries record a comment's length and files, not its text. Notification rows are
written in the transaction of the event (submitted/assigned, unassigned, reassigned, returned,
approved, rejected, resubmitted, comment, reply), never to the actor and never to an officer for an
internal note; links point to the recipient's own request page. Email and SMS remain stubs
(`ExternalNotifier`).

**D-087 Request audit entries** all use `entityType = "Request"` and the request id, including
files, comments and super-admin views, so the request's audit trail is one query. The trail shown
on the request page starts at the first submission; draft-period entries stay out like the draft.

**D-088 Screens.** Officer: «طلباتي» (`/association/requests`, drafts included), «طلب جديد»
(`/association/requests/new`: program then initiative, creating the draft), the form
(`/association/requests/[id]/edit`) and the request page. Supervisor: «قائمة أعمالي»
(`/supervisor/queue`: open requests assigned to them) and «الطلبات» (`/supervisor/requests`: all
submitted requests in their programs). Unit manager: «الطلبات» and «الإسناد» (`/manager/assignment`:
unassigned requests, requests held by deactivated supervisors, supervisor workloads in assignment
order). Super admin: `/admin/requests` with no navigation item, reached from the association page
(request count) and from request entries in the audit log. One shared list (`RequestListPage`) and
one shared request page (`RequestView`) serve every role; what they show and allow comes from the
server per role. The navigation marks the most specific matching item (`activeNavHref`).
«مقدَّم» and «فحص الاكتمال» last only for the instant of submission, so their big status numbers
are shown only when not zero. The request page's side column (decision panel, assignment,
timeline, audit trail) is sticky and scrolls on its own, so the «القرار» panel never covers the
timeline; below `lg` the decision is a fixed bottom bar.

**D-089 Requests table rendering.** `RequestsTable` renders its rows on the server; only the
checkboxes, the hover actions, the selection bar and the dialogs are client islands sharing one
selection context (`request-selection.tsx`). Date cells let the Hijri and Gregorian parts stack
(each part kept unbroken in `DateDisplay`) so the row actions stay inside the card.

**D-090 Intermittent hydration error in production builds (open, not caused by a known code
path).** Production builds (`next build` + `next start`, Turbopack, Partial Prerendering) log
React error #418 («hydration mismatch») on some page loads, sometimes followed by
`Cannot read properties of null (reading 'parentNode')` from the streaming scripts; the page then
re-renders on the client and works. Measured with headless Chromium on the screenshot database:
about 1 in 10 loads of the request lists and the request page; on `main` (Phase 2) 1 in 25 loads of
`/supervisor` and none in 25 of `/manager`. It never appears in `next dev`, where React would name
the mismatching element, and moving the requests table rows to the server, removing the band's
streamed figures or turning off link prefetching did not remove it. Recorded in ROADMAP «Open items
before production» for investigation (a React profiling build or the next Next.js patch release).
A stale incremental build can raise the rate sharply; the review screenshots (private material) were taken from a clean build.

**D-091 Safe deletes (incident during Phase 3 verification).** While investigating D-090 a
`git worktree` of `main` and a scratch copy of the project were made in the session's scratch folder,
each with a `node_modules` junction to this project's `node_modules`; their builds also created
`.next/node_modules/*` junctions (Turbopack links for `pg`, `@node-rs/argon2`, `@prisma/client`).
The cleanup commands were, in this order:
1. PowerShell `(Get-Item <copy>\node_modules).Delete()` for both copies (removes the junction only);
2. `git worktree remove --force <scratch>\wt-main` (failed part-way with «Filename too long»);
3. PowerShell `Remove-Item -Recurse -Force <scratch>\devcopy` (failed part-way on long paths);
4. Node `fs.rmSync(<scratch>\devcopy | wt-main, { recursive: true, force: true })`;
5. in the project, Git Bash `cd .next && for f in *; do [ "$f" != dev ] && rm -rf "$f"; done`.
One of the recursive deletes (2, 3 or 5) followed the `.next/node_modules` junctions and emptied the
three packages they point to. Every link these commands could meet pointed into
`<project>\node_modules` (listed after the incident: the only links in
the project are the six `.next/node_modules` and `.next/dev/node_modules` junctions to those three
packages, and `node_modules` itself contains no links), so nothing outside the project folder was
reachable; the other deleted paths were all inside the scratch folder. `npm install` restored the
three packages without changing `package.json` or `package-lock.json`, and all 1,002 locked packages
were checked present. Rule since then (CLAUDE.md): no raw recursive deletes on copies of the project
or on `.next`; use `scripts/safe-remove.mjs`, which unlinks every link without following it before
deleting and refuses paths outside its `--root`, the project folder and real `node_modules` folders
(tested in `tests/unit/safe-remove.test.ts`).

**D-092 Design handoff v2 replaces direction C (2026-10-25, owner's request).** The Presidency's
reviewer approved the design handoff (private), aligned with
prh.gov.sa, and the owner asked for it across the whole platform, with a public home page that
carries the Presidency's strategy. Choices made with the owner:
- **Scope:** the whole platform. The token names stayed and only their values changed, so screens
  built in Phases 1 to 3 pick up the palette without edits. The shell was rebuilt (gov banner, white
  header with both logos, green navigation bar with icons and a role call-to-action, white page head,
  footer) and so was the login. `PageBand` keeps its name and API: `.page-head` remaps the on-band
  colours to ink inside it, and `.band-scope` restores them on green elements, so content written for
  the former green band needed no rewrite. Key figures moved below the head as cards.
- **Font:** Cairo is kept (the handoff's IBM Plex Sans Arabic was not adopted).
- **Logos and photographs are committed.** The handoff's platform and Presidency logos are in
  `public/brand/` and the placeholder marks are removed. The Haramain photographs on the home page
  come from the strategy outline (`public/images/haramain/`). The official vector logos are still
  to be requested.
- **Leadership statements** on the home page are text with name and title, without portraits.
- **Contrast:** handoff colours that fail WCAG AA were darkened slightly (primary `#177a4d`, gold
  marks `#a38439`, gold button `#8a6f2e`, warning `#985a00`); the chart palette keeps its earlier,
  colour-blind-checked values.
- **Home page content** comes from the database (SiteContent vision and mission, core values,
  strategic objectives, available programmes with available-initiative counts), so the unit's edits
  show without a release. The initiative texts and the leadership statements are fixed copy in
  `src/config/initiative.ts`. The handoff's sample contact details, social buttons and page-feedback
  bar were left out, because they would be invented or non-functional.

**D-093 Interior redesign and leadership portraits (2026-10-26, owner's request).** The owner found
the first pass of the handoff too plain inside the platform and asked for a richer interface, and
for the leadership portraits on the home page (reversing the text-only choice of D-092). Changes:
card headers with icon tiles and a hairline, status as pills, key-figure cards with icons and
links, quick actions on every dashboard, breadcrumbs from the navigation, the arch empty state,
the request stepper and per-section cards on the request page, programme cards on the new-request
page and a step guide beside the request form, and tinted timeline icons. Content stays real: every
figure and list comes from the database, quick actions point to existing routes only. Portraits of
the Custodian of the Two Holy Mosques, the Crown Prince and the President of Religious Affairs are
taken from the strategy outline. Fixed on the way: the request page's side column let its cards
shrink, which collapsed the decision panel (`[&>*]:shrink-0`). Lightning CSS dropped a
`:has(table)` rule, so the header-to-table rule uses a `data-table` attribute instead.

**D-094 Association self-registration (2026-10-26, owner's request).** Associations can apply from
the public site (`/register`), in a five-step journey: welcome (what joining means, what to
prepare), association data (name, license number of the National Center for Non-Profit Sector,
classification from the initiative document, region, city, contact), fields of work (the
Presidency's available programmes), the officer and the account (username and password chosen by
the applicant), and the values pledge with a summary. Each step shows a Haramain photograph and a
line of the strategy (vision, objectives 5 and 1, the values التعاون and تعظيم الحرمين).
- **Nothing is created before approval.** An application is an `AssociationRegistration` row
  (status PENDING). The super admin reviews it (`registrations.review`, `/admin/registrations`);
  approval creates the association, its officer account and the audit entries in one transaction,
  re-checking that the license, username, email and national ID are still free. Rejection needs a
  reason, which the applicant sees.
- **The password** is hashed with argon2 at submission and stored only as a hash; approval moves the
  hash to the credential account (`createUserWithPasswordHash`, `mustChangePassword` false, as the
  applicant chose it), and any decision clears it from the application. Snapshots in the audit log
  carry an explicit field list (no hash, no national ID).
- **Abuse limits:** five submissions per hour and twenty status lookups per fifteen minutes per
  client (in-memory limiter, same caveat as the other limits), a honeypot field, server-side
  validation of everything (the step checks in the browser are a convenience).
- **Status tracking** (`/register/status`) needs the reference (random, `JM-` and eight characters,
  not sequential) together with the license number; it shows the status, the dates, the reason when
  rejected and the username when approved.
- Entry points: the login page (a gold «جمعية جديدة؟» card and a tracking link), the public header,
  the home hero and closing band, and the footer.

**D-095 Upgrade of the handoff design: cards, key figures, icons, navigation, logos, timeline
(2026-10-26, owner's request, branch `my-design-changes`).** The owner kept the handoff design
(D-092) as the base and asked for it to be upgraded, not replaced: the key-figure tiles looked
generic, cards drifted apart (radius, border, shadow, hover, motion, focus, header), icons were
inconsistent, the navigation bar was cramped and the two logos crowded each other. Options were
rendered on a temporary page (light and dark, later deleted) and chosen by the owner:
- **Key figures:** identical white tiles with label, figure and caption; no icon tiles, no featured
  green tile, no arch watermark. Colour only for attention (`attention: "bad" | "warn"`, only
  while the count is above zero); `emphasis` and the label-to-icon map (`figure-icons.tsx`) were
  removed. The request list status filters use the same tile; selected = gold top bar and green
  border.
- **Interactive cards** (`.card-link`): border green in light and gold in dark, `shadow-2`, 1px
  lift; focus ring inside the card. Applied to linked key figures, list filters, programme choice
  cards and the login registration card. Cards that are not links lost their hover.
- **Motion:** one 200ms ease-out for all transitions (Tailwind's default now points at the token);
  staggered page entry; everything off under `prefers-reduced-motion` except loading spinners.
- **Shadows** made visibly distinct in three levels; dark mode adds a faint top light.
- **Focus ring:** `--focus` is green in light (`#177a4d`, 5.35:1 on white) and stays gold in dark.
- **Card headers:** one style, the gold diamond and a hairline; icon tiles removed from every card
  header (about fifty) and from the six hand-made headers.
- **Radii:** outliers moved onto the scale (login registration card 14, tab bars 14, icon tiles 10).
- **Shortcut tiles** (`QuickActions`) removed from the four dashboards; the navigation and the gold
  call-to-action already lead to the same routes.
- **Icons:** none removed for their own sake; one icon per concept (requests Inbox, templates and
  documents FileStack, users UsersRound, adding a user UserRoundPlus, assignment UserRoundCheck,
  registrations ClipboardList, reports ChartColumn), sizes 16/18/20 by role (14 only beside
  captions), one 1.75 stroke set globally on `svg.lucide`.
- **Navigation bar:** 64px, 16px semibold labels, active fill plus a full-width gold bar, disabled
  items at 60% white with a not-allowed cursor, 44px call-to-action; icons hide from 1024 to 1279px
  so the super admin's seven items fit (measured with no overflow at 1024, 1280, 1366, 1440 and
  1920px for all roles).
- **Logos (option A):** the platform's identity leads at the header start; the Presidency's logo sits
  on the far side after the user tools with a hairline and clear space, on a padded white plate in
  dark mode, hidden below 640px. A class conflict had kept it visible on phones; it is now wrapped.
- **Timeline:** one shared diamond timeline (`src/components/ui/timeline.tsx`, from direction C)
  for «مسار الطلب», «خطوات الطلب» (done green, current gold, upcoming grey) and «دليل التقديم» (all
  grey); the form guide's help text is a flat note with a gold side rule.
- **Kept as they were:** the palette and radii scale (the ivory, sharp-cornered look was shown and
  not adopted), the Arabic-Indic zero of the digit face (redrawn lozenges were shown and declined),
  and the boxes inside cards.
- **Not verified on screen:** the super admin pages and the request detail page, because the dev
  database's super admin password differs from `.env` and the database has no requests; the owner
  chose not to change data. Both use the shared components checked elsewhere.
- **Follow-ups after the owner's review on a wide screen (same day):**
  - **Full-width top:** the gov banner, header and navigation bar span the whole screen; page
    content stays at 1360px (option B of two rendered layouts; A, everything at 1600px, was not
    chosen).
  - **Sticky header and navigation:** on signed-in pages the white header and the green bar stick
    together; sticky side columns moved to `lg:top-[168px]` and anchors to `lg:scroll-mt-44`. The
    nav focus ring stays keyboard-only (verified: a mouse click does not show it).
  - **Hover on every card:** `.card-hover` (border green in light, gold in dark) on all cards,
    `.card-hover-band` on green surfaces, `.card-link` adds lift and shadow on clickable cards.
    **Bug fixed:** the card hover rules sat in Tailwind's components layer, where each card's own
    `border-line` and `shadow-1` utilities overrode them, so the hover of the first pass never
    showed. They now sit outside the layers. Verified by hovering every card in both themes.
  - **Home page:** all seven objectives share the gold border; the programmes section, «كيف يعمل
    الإشراف الفني» and the closing band were removed with their links; the President's word is a
    soft gold card with the arch. The contrast script now also checks `ink-subtle`, `ink` and
    `brand-ink` on `accent-soft`.
  - **Not done here:** a logo or photo per account in place of the initial in the user chip needs
    a schema field, an upload screen and permissions, so it is left for its own task.
- **Third review (same day):** the page head now spans the full width like the header, while key
  figures and cards stay centred at 1360px (the owner accepted that their edges no longer align
  with the title). Hover was narrowed again: only clickable cards (`.card-link`) and key-figure
  tiles (`.card-hover`) react; information cards stay still, and `.card-hover-band` was removed.
  On the home page «مراحل التنفيذ» was removed (and `INITIATIVE.phases` with it). The public
  header's section links follow the page order with a new first link «القيادة» to the leadership
  section, spread across the header from 1280px; the footer uses the same order.

**D-096 Leadership statements move into the home hero (2026-10-27, owner's request).** The hero's
Kaaba photograph is replaced by a rotating panel (`src/components/home/hero-quotes.tsx`) showing
the King's and the Crown Prince's statements and the President's word one at a time, every seven
seconds, with dots and a pause button; it pauses on hover or focus and does not rotate under
reduced motion. The separate section «خدمة الحرمين الشريفين مسؤولية وشرف» was removed; the panel
keeps the `#leadership` anchor so the header and footer link «القيادة» still lands on it. The hero
text column gained start padding on wide screens to sit nearer the centre.
- **Managed by the super admin (same day).** The statements moved from `src/config/initiative.ts`
  to the `home_quotes` table (seeded once with the three statements and their bundled portraits;
  the seed leaves a non-empty table alone). «الإعدادات › كلمات الصفحة الرئيسية»
  (`/admin/settings/home`, permission `content.manage`) adds, edits, hides, reorders and deletes
  them, each with an optional portrait uploaded through the image pipeline (owner `quote`).
  Portraits of statements are public content: `/api/images/quote/<id>` is served without a
  session, unlike user pictures and logos. Removing or replacing the portrait of a seeded
  statement drops its bundled image. With no published statement the hero shows the Kaaba
  photograph in the arch again. Every change is audited (`home_quote.*`, `setting.updated`).
- **Two looks, chosen by the admin.** Of five options rendered for review, the owner kept «د»
  (cream card, portrait over its top edge) and «هـ» (translucent card with a gold border). The
  setting `public.heroQuoteStyle` (`cream` by default, or `card`) is chosen on the same admin page
  with a miniature of each. The development page `/dev/hero-quotes` (git-ignored) shows both.

**D-097 Dashboards follow the design handoff closely again (2026-10-27, owner's request).** The
owner's management asked for the three role dashboards (unit manager, supervisor, association
officer) to stay close to the handoff v2. This reverses, on these dashboards only, parts of D-095:
- Key figures (`KpiRow`, `src/components/dashboard/kpis.tsx`): 38px icon tile tinted by the
  figure's colour, label, figure, caption; the first tile is the featured green tile with a faint
  arch; linked tiles show the chevron. «إجمالي الطلبات» of the unit manager carries this Hijri
  month's submissions as a pill. Other pages keep `BandFigures`.
- Shortcut tiles (`QuickActions`) are back under the key figures, with real counts in their hints
  and only routes that exist: six for the unit manager, four for the association officer. The
  handoff's «إدارة المشرفين», «إضافة جمعية» and «التقارير» tiles are not shown (super admin's
  work, or Phase 6).
- Dashboard card headers use the handoff's 36px icon tile (`PanelHeader icon`); other cards keep
  the gold diamond. Empty states inside dashboard cards use the arch illustration.
- Unit manager: the critical notice names the overdue and unassigned counts with «عرض المتأخرة»
  and «إسناد الآن»; requests per programme are split into decided (green) and open (gold); the
  monthly card compares submitted with decided per Hijri month and switches between 3, 6 and 12
  months (`?months=`); the workload table adds the assigned programmes, the load as each
  supervisor's share of open assigned requests, and a link to that supervisor's requests; overdue
  rows open the request and offer assignment when unassigned. A print button joins the date.
  Not built: the period selector, refresh, report export and supervisor reminders (no data or
  phase behind them yet).
- Supervisor: key figures إجمالي، بانتظار قرارك، متأخرة، معتمدة; «مراجعة الطلب التالي» opens the
  nearest-deadline request; the queue card has tabs (الكل، قيد المراجعة، فحص الاكتمال، معاد
  للتعديل، متأخرة, `?tab=`) with counts, and a table with deadline pills (late red, two working
  days or less amber) and «مراجعة»; status distribution and overdue requests follow.
- Association officer: the returned-request notice offers «عرض الملاحظات» and «تعديل الطلب»; the
  requests table has a search box, and returned requests get a gold «تعديل» button; the latest
  request with its stepper and the submission guide stay.
- Request lists gained an «المتأخرة عن المهلة» filter (`?overdue=1`) used by these links.
- Fixed on the way: the screen-reader label of an empty table header was absolutely positioned
  outside the table's scroll box and widened the page on phones (`Th` and dashboard tables are now
  `relative`).

**D-098 Home page: objectives hidden, values photograph in the rosary frame (2026-10-27, owner's
request).** The strategic objectives section is no longer rendered on the home page and its
header and footer links were removed; `ObjectivesSection` stays in the code for when it returns
(the hero's key figure «أهداف استراتيجية» still counts them). The photograph beside the values is
now the Kaaba with the clock tower (`kaaba-clock-tower.jpg`, square, so it fills the shape) cut to
the outer silhouette of the eight-lobed rosary frame (`public/brand/masba7a.png`), with a soft
green shadow, and the frame is drawn over it (`masba7a.png`, `masba7aDark.png` with white rings in dark
mode). The mask `public/brand/masba7a-mask.png` was generated
from the frame's outline (`.masba7a-mask` in `globals.css`) and works the same in both themes.

**D-099 Registration: city from a list, darker Kaaba on the wheel (2026-10-27, owner's request).**
«المدينة» on the registration form is a dropdown of the chosen region's city and governorates
(`src/lib/saudi-cities.ts`), disabled until a region is picked and cleared when the region
changes; the server refuses a city outside the region. The first slide of the registration wheel
uses `kaaba-tawaf-dark.jpg`, a darkened, slightly green-tinted copy of the Kaaba photograph, so the
quote over the bright marble reads clearly. The admin's association form keeps free text for city
and region.

**D-100 Registration: both emails required, association logo, larger wheel (2026-10-27, owner's
request).**
- «البريد الإلكتروني الرسمي» of the association and «بريد المسؤول» are required on the
  registration form and by the server (`requiredEmail`).
- The form takes an optional association logo (PNG, JPEG or WebP, up to 2 MB) under the name. With
  no session, it is staged through the public route `/api/registration/logo` (same-origin only,
  ten uploads per hour per client) under a fixed uploader and the `registration-logo` context;
  the upload's random id is what the form posts, usable once within the hour. On submission the
  file moves to `images/` and its key is kept on the application (`logoKey`); reviewers see it on
  the application page (served only to `registrations.review`). On approval the key moves to the
  new association and is cleared on the application, so a later logo change on the association
  never leaves the application pointing at a removed file.
- The registration wheel is larger (760px disc; 360px visible from 1280px, 400px from 1536px) and
  darker (the facing photo under 70% green, the others under 90%).

**D-101 «ملف الجمعية» for the association officer (2026-10-27, owner's request).** The navigation
item is now a page (`/association/profile`): key figures (requests submitted, under review,
approved, member since), an identity card (logo on a white plate over the green band, name,
classification, licence, location, status), the registry data, the editable «بيانات التواصل
والشعار», the programmes chosen at registration, the officer's account (with «تغيير كلمة المرور»)
and the association's record (registration reference, submission, approval and joining dates).
- The officer may change only the contact name, the official email, the phone (Saudi mobile, all
  required) and the logo, through the new permission `associations.profile` (officer, own
  association). The service always uses the actor's own association, never an id from the request;
  the logo goes through the usual image pipeline, and `applyImageChange` accepts the officer only
  for their own association. Name, licence, classification and location stay with the super admin
  (a notice says so). An inactive association cannot be edited. Changes are audited as
  `association.profile_updated` with before and after.

**D-102 A simplified interface for the associations' officers (2026-10-28, owner's request).** Many
of the officers who will use the platform are older and less used to web applications. The owner
asked to keep the logic and make the association area as clear and uncluttered as possible. The
staff areas are unchanged except where noted.
- **Text size.** The whole interface is sized in rem, so the root size scales it. A «حجم الخط»
  control (three letters «أ», `components/layout/text-size.tsx`) sits in the header of every
  signed-in area and of the sign-in pages, and in the phone menu: normal 100%, large 112.5%,
  larger 125%. The choice is kept on the device (`localStorage`) and applied before the first
  paint by a script in the root layout. The association area (`AppShell easy`, `data-easy`) opens
  at «كبير» until the officer chooses. Checked at 1024px with «أكبر»: no horizontal scrolling.
- **Navigation.** الرئيسية، طلباتي، النماذج، ملف الجمعية، المساعدة, with the gold «تقديم طلب جديد»
  as the only way to start a request (the duplicate «طلب جديد» item was removed). The phone menu
  now starts with that gold button and the text-size control, and ends with a labelled
  «تسجيل الخروج» (all roles).
- **The request form became a wizard** (`request-wizard.tsx`): one subject per screen; moving
  between steps saves the draft, and so does leaving a field (700ms after); a line says when it was
  last saved; a button saves and leaves. The review step lists what was written with «تعديل» per
  block and a checklist of what is still empty; after a refused send the server's completeness
  list replaces it, each item with «الذهاب لإكماله» to its step. Each required file is a card
  (attached or not, the accepted types, «اختيار ملف لإرفاقه» or drag and drop, an upload progress
  bar, «استبدال بنسخة أحدث», «حذف» on never-submitted drafts). The old one-page form and its side
  guide were removed (`RequestForm`, `RequirementFiles`, `FormSteps`, `NewRequestForm`).
- **Messages** with the unit say who wrote each one («من الوحدة الإشرافية» / «منكم»), with one box
  to write and an optional file; no reply threading for the officer. **«المساعدة»** (new) answers
  seven questions with numbered steps (a new request, the statuses, a returned request, files,
  messages, text size, the password), using the platform's real limits for files.
- The staff request page (`RequestView`) lost its officer-only branches; associations have their
  own page. Read-only addition: `services/association-home.ts`.
- **The first version of the pages** gave the area a look of its own: statuses renamed in plain
  words, «طلباتي» in four tabs by whose turn it was, requests only as cards, large page heads,
  56px fields and buttons, separate wizard steps for the initiative's data and its files. The
  owner found it odd, unclear and vague the same day; D-103 replaced it. The points above remain.

**D-103 The association pages, second version (2026-10-28, owner's feedback on D-102).** The owner
found the first version odd, unclear and vague, and asked why «النماذج» had no filter. What made it
so: it left the platform's visual language for a look of its own; it enlarged twice (larger
components on top of the larger root size); it renamed the statuses, so the association and the
unit no longer used the same words; its sentences were general where facts were needed; the
request page showed progress three times; and the templates were one long list. The second version
keeps the logic and D-102's text size, navigation, wizard, messages and help, and returns to the
platform's components with the facts written out:
- **One look.** The association pages use the page head, cards, tables, status pills, buttons and
  fields of the rest of the platform at the design system's sizes; only the root size is larger
  (112.5% by default). The first version's kit (`easy.tsx`) was removed.
- **Official status names.** A status always shows the name the unit uses (`StatusText`; the super
  admin can rename it). `lib/association-status.ts` only explains it: per system key one sentence
  on what it means, the next step in a few words, whose turn it is («مطلوب منكم» or «لدى الوحدة
  الإشرافية»), and for drafts and returned requests what to do.
- **Requests** (`AssocRequestsTable`): a table (الطلب with its number and programme, تاريخ الإرسال,
  الحالة, الخطوة التالية with whose turn, and one worded button: «إكمال الطلب», gold «تعديل الطلب»,
  «عرض الطلب»), or, where the table has no room, a list of entries with the same facts; returned
  requests are tinted. The switch is a container query in rem (64rem), so it follows the chosen
  text size as well as the screen. «طلباتي» filters by the official statuses with counted tiles
  (`?status=`; the two transient statuses, submitted and completeness check, only when not zero)
  and a search; D-102's `group` filter was removed.
- **Home:** the key figures (sent, under review, returned, approved; each opens «طلباتي» at that
  status; labels wrap rather than being cut), each returned request as a notice with the
  supervisor's latest note, its date and «تعديل الطلب», a notice for drafts, «آخر طلبات الجمعية»,
  and «كيف يسير الطلب؟» in four steps with the configured review period.
- **The request page** has the staff page's structure: the head with the official status and
  «العودة إلى طلباتي»; the four stages and four facts (date sent, last update, next step, and the
  review time left; before the review starts, its length, e.g. «٧ أيام عمل بعد إعادة الإرسال»; or
  the decision date), four in a row only where a date fits on one line; a «حالة الطلب» panel (what
  the status means, the supervisor's notes or the decision's note with their dates, what was
  missing when sending failed, «المطلوب منكم» with the button); then messages, data and files; the
  actions and the history at the side.
- **A new request** follows the registration page: the steps listed at the side (`StepsAside`; on
  phones «الخطوة ١ من ٥» with a bar) and one card per step (`StepCard`). Step one is the programme
  cards and the initiatives as a list of choices (with a search above six), then «اخترتم: …». The
  initiative's data and files now share one step, «متطلبات المبادرة», shown only when the
  initiative has requirements. Every field is required unless marked «(اختياري)».
- **«النماذج» can be filtered by programme:** a side list «اختاروا البرنامج» with «جميع البرامج»,
  «نماذج عامة لكل البرامج» and each programme that has published templates, with counts
  (`?program=`), and a search by title. With all programmes shown, the templates are grouped under
  their programme. Each one shows its file type as a coloured tag (PDF, Word, Excel), its
  description, the initiative it is for, the attachment it is uploaded as, its size and last
  update, and «تنزيل». Read-only services: `readerTemplates`, `readerTemplateFilters` (published
  templates only, `templates.read`).
- **«ملف الجمعية» and «المساعدة»** use the standard two-column layout; the help lists the official
  status names with their meaning and next step from the same source.
- Shared changes: an `Alert` keeps at least 15rem for its text, so on a narrow screen its buttons
  move below it instead of squeezing it (all roles); `KpiRow` takes `wrap`. Verified at 1440px,
  1024px and 390px with the three text sizes (no horizontal scrolling), with temporary preview
  requests and templates on the demo association, deleted afterwards.

**D-104 The request form speaks of «المشروع» (2026-10-28, owner's request).** Once the association
has chosen the programme and initiative, the form talks about the project, not the request: the
general fields are «اسم المشروع» and «وصف المشروع» (`GENERAL_FIELD_LABELS`, so validation and
completeness messages follow), the first step is «عن المشروع», and the review, the help page, the
request views and the title column/search use the same words. «الطلب» stays for the envelope:
sending, statuses, the request number and the list of requests. Data model unchanged (`title`,
`description`).

**D-105 Gold actions and red alerts for the association (2026-10-28, owner's request, "for now").**
In the association area every filled action button (submit, continue, send, edit, download, save)
uses the `gold` variant (`#8a6f2e`) instead of green `primary`, and the alerts that ask the
association to act (request returned, unsent drafts, missing items before sending) use the `danger`
tone. Outline and ghost buttons, success messages and the informational note on «ملف الجمعية» are
unchanged. Other roles are unchanged.

**D-106 User menu and accessibility panel in the header (2026-10-28, owner's request).** The user
chip opens a menu (as in the design handoff) holding «المساعدة» (the association's help page, now
out of its navigation bar; `HELP_HREF`) and «تسجيل الخروج», which left the header row for every
role. The inline text-size buttons gave way to the handoff's access icon, which opens «أدوات سهولة
الوصول» with the text size and the theme (light or dark), on the signed-in, public and login
headers. The handoff's language button is left out (Arabic only); its high-contrast switch was
added the same day (D-107). The phone drawer keeps its text size and sign-out.

**D-107 High contrast (2026-10-28, owner's request).** «التباين العالي» (تشغيل / إيقاف) in the
accessibility panel sets `data-contrast="high"` on the root, kept on the device
(`portal-contrast`) and applied before first paint like the theme. `tokens.css` overrides the tokens
on top of either theme: black (or white) text, near-black muted text, darker greens, gold and
status colours in light, lighter ones in dark, visible borders and a black (gold in dark) focus
ring. Screen only.

**D-108 Notification bell; the theme button leaves the signed-in header (2026-10-28, owner's
request).** The theme is now set in the accessibility panel (D-106), so the signed-in header's moon
button gave way to the bell of the design handoff: the unread count on the bell and the latest eight
notifications (`listNotifications`) in a panel; opening one marks it read
(`markNotificationReadAction`, own rows only) and «تعليم الكل كمقروء» clears them. A full
notification centre page remains Phase 4 work. The public and login headers keep the moon. The
signed-in and login footer shows the Presidency's white logo above the copyright line.

**D-109 The association's look on every role (2026-10-28, owner's request).** What D-105 and the
association tweaks did for one area now applies platform-wide: the `primary` button variant is the
gold action (`#8a6f2e`, dark-mode gold in dark), table headers are 14px bold ink (`TH`,
`SortHeader`, dashboard tables), key-figure labels are bold ink and captions semibold (`KpiRow`,
`BandFigures`), and «النماذج» reads «المرفقات» in every menu and page title. The association keeps
its larger text and its red alerts; other roles' alerts are unchanged.

**D-110 The request as a formal document (2026-10-28, owner's request).** «طباعة الطلب (PDF)» on
the association's and the staff's request pages opens `/account/requests/[id]/print`: an A4
portrait document in black and white (logos in greyscale) with a letterhead, a reference table,
numbered sections in bordered tables (applicant, programme and initiative, project, initiative
requirements, attachments, the unit's decision), signature lines and a stamp area, and the issuing
line and «صفحة ن من م» in the page margin. The browser saves it as PDF. Access follows
`getRequestDetail` (404 outside the reader's scope). The general print styles stay as they were.

**D-111 Live notifications, auto-read and toasts (2026-10-28, owner's request).** `notify()` and
the read paths call `signalUsers`, a `pg_notify` inside the same transaction (delivered on
commit). Each app process holds one `LISTEN` connection (`src/server/realtime.ts`, reconnects
after 5 s, only while someone listens) and fans signals out per user to
`/api/notifications/stream`, a Server-Sent Events stream (snapshot on connect, coalesced updates,
25 s heartbeat, browser retry 15 s). SSE was chosen over WebSockets: the traffic is one-way, it
runs on `next start` without a custom server, and it passes Caddy as is. The bell keeps one
EventSource per tab; a new notification shows a toast and, when the user allowed it from the bell
and the tab is in the background, a system notification. Opening a request (or its edit page)
marks the user's notifications for it read (`MarkRequestSeen`). Toasts (`src/components/ui/
toaster.tsx`) confirm saves and creations (`useActionForm`, confirm dialogs), sending a request,
saving a draft, decisions, reassignment, comments and messages.

**D-112 Pages open at the top; «الأدلة والنماذج» (2026-10-29, owner's request).** Navigating to
another page scrolls the window to its top (`src/components/layout/scroll-to-top.tsx` in the root
layout); Next.js alone scrolled only the page segment into view, under the sticky header. Query-only
links (tabs, sorting, filters) and back/forward keep their position; `/admin/associations/new` is
left out at the owner's request. The published templates section («المرفقات») is renamed
«الأدلة والنماذج» in the navigation, titles and links; request attachments and attachment types keep
their names.

**D-113 «الأدلة والنماذج», second version (2026-10-29, owner's request).** The owner found the page
unclear and asked for clearer filters and realistic content. A template now has a kind
(`TemplateKind`: GUIDE «دليل» for reading, FORM «نموذج» to fill in and attach; existing rows default
to FORM), chosen by the super admin in the template form and shown as a column in the admin list.
Every reader (association, supervisor, unit manager) gets the same page
(`components/templates/templates-library.tsx`): the kind as tabs with counts, the programme
(with counts for the chosen kind) and words in one search form with «مسح التصفية», a results line
naming the active filters, and cards grouped by programme (guides before forms) with the kind, file
type, programme and initiative, and for a form the attachment name it is uploaded under. The
association page opens with three numbered steps. `npm run db:seed:dev-templates` adds ten
published sample guides and forms (isDemo, one-page placeholder PDFs). The test template «do this»
was archived (not deleted) in the local database.

**D-114 The association prints only an approved request (2026-10-29, owner's request).** «طباعة
الطلب (PDF)» is offered to the association only when the request is approved
(`RequestCapabilities.canPrint`); before that its request page says that printing opens after the
unit's approval, and the print route answers 404. Staff print at any stage, as before (D-110).

**D-115 Several initiatives in one request; the association's own files (2026-10-29, owner's
request).** The association chooses one programme and one or more of its initiatives (checkboxes,
in the order ticked, with the chosen ones shown as removable chips). `request_initiatives` holds
every chosen initiative; `Request.initiativeId` stays the first one, so lists, filters and
dashboards keep working, and the migration links every existing request to its initiative. The
requirements of the chosen initiatives are combined without repeats (owner's choice): a field once
per key, a file once per attachment type, required when any initiative requires it; the snapshot
at submission keeps the combined list. Submission checks that every chosen initiative is still
open. On the review step the association may add files of its own beyond the requirements
(«ملفات إضافية من الجمعية»): any type the settings allow, within the storage quota, at most ten per
request, with versions like any request file; staff see them with the request and in the printed
document.

**D-116 Two-step review: the supervisor evaluates and signs, the unit manager decides (2026-10-29,
owner's request).** A request under review now has a `reviewStage` (SUPERVISOR, then MANAGER); its
status stays «قيد المراجعة», so the association sees no step in between and no new notification
until the request is approved, rejected or returned.
- **Supervisor.** «اعتماد» became «تقييم واعتماد»: a dialog with the five acceptance criteria
  (`config/review-criteria.ts`, the owner's text), each met or not met with an optional note, the
  reviewer's note («ملاحظة المراجع الفني»), a drawn signature (PNG, checked on the server) and the
  password re-entered (a wrong one is refused and audited). It saves a `RequestEvaluation`, moves
  the request to the unit manager and notifies the managers. The supervisor can no longer approve
  directly (also not in bulk); return and reject stay until the request is sent on (owner's choice).
- **Unit manager.** «اعتماد نهائي» only after the evaluation; return and reject at any time. A
  decision sends the request back to the supervisor stage (a resubmitted request starts with the
  supervisor again) and notifies the assigned supervisor of the outcome. The dashboard shows how
  many requests wait for the manager; the request lists have a «مرحلة المراجعة» filter and mark
  those rows «بانتظار مدير الوحدة».
- **Programme and initiatives.** The supervisor (before sending) and the unit manager may change
  them, never the content: only open programmes the assigned supervisor covers, so the request
  stays in that supervisor's scope. The requirements snapshot is recomputed; files and data stay.
  Each change is a `RequestScopeChange` (before, after, reason), audited; the supervisor is told
  when the manager made it.
- **Staff page.** Under the stepper (five steps for staff, with «اعتماد مدير الوحدة»), cards for
  the programme and each initiative with «تعديل البرنامج والمبادرات»; the evaluation card (criteria,
  notes, signature); «سجل الطلب» joins status moves, evaluations and changes. The printed request
  shows the supervisor's drawn signature on staff copies and the unit manager's name once decided.

**D-117 «تقييم واعتماد» in two short steps; the unit manager signs the final approval (2026-10-29,
owner's feedback on D-116).** The owner found the evaluation dialog too wordy. It now has two
steps: first «معايير القبول والامتثال» as one compact list (each criterion with ✓ / ✗ and a small
note button that opens a note field only when wanted; the criteria's hints moved to a tooltip) and
«ملاحظة المراجع الفني»; «توقيع وإرسال إلى مدير الوحدة» then shows only the signature box and the
password, with «رجوع» and «تأكيد وإرسال». The unit manager's «اعتماد نهائي» (single or bulk) now
also needs a drawn signature and the password (`approveRequests`; a wrong password is refused and
audited); each approved request keeps a `RequestApproval` with the signature. The evaluation card
shows both signatures side by side, and the printed request carries the manager's signature in
its block.

**D-118 «البرنامج والمبادرات» under the stepper (2026-10-29, owner's feedback, three rounds).** Neither
a quiet strip nor a green banner with icons was right. It is now a card right under the stepper,
typography only, no icons: the programme on the right on a light green ground with a gold rule
(«البرنامج», then the name large and bold), the chosen initiatives on the left as a numbered list
each in its own bordered box (one or two per row; with several, a small circled order number; the
programme.initiative code «٣٫٣» was dropped as confusing), and a plain «تعديل» button when the
user may change them. On a phone the programme sits above the list. For staff, the
head's subtitle is only the association's name, since the programme is in the card.

**D-119 «المسارات» above the programmes (2026-10-30, owner's request).** The Presidency's technical
supervision falls under group nine (منظمات خدمة ضيوف الرحمن) and is organised in five tracks
(«المسارات الخمسة في نطاق الإشراف الفني», names and descriptions from the early draft portal):
الدعوة والإرشاد والتوعية الدينية والفكرية، العناية بالقرآن الكريم والمصاحف، العناية بالتطويف
والمطوفين، البحوث العلمية والمطبوعات والترجمة، خدمة الحجاج والمعتمرين والزوار.
- **Data.** `Track` (number, name, description, order, archived) and `TrackProgram`: a programme may
  sit in several tracks. Seeded create-only from `prisma/seed/tracks.json`. Neither source PDF maps
  programmes to tracks, so the seeded links are a proposal from the programme and initiative names
  (الأئمة والمؤذنين → الدعوة والقرآن؛ الدروس العلمية وإجابة السائلين → الدعوة؛ إصدارات الحرمين →
  البحوث؛ مقرأة الحرمين → القرآن؛ الحسبة والتوعية الميدانية → الدعوة والتطويف وخدمة الحجاج؛
  الدورات التدريبية → الدعوة وخدمة الحجاج) for the super admin to correct.
- **Editing.** «المسارات» is the first tab of «البرامج والمبادرات»: the super admin adds a track (numbered
  after the last), edits its name and description, chooses its programmes and archives or restores
  it; every change is audited. The unit manager and supervisors read it. Programmes in no active
  track are listed in a warning.
- **Internal only.** Association officers never see tracks: the loaders refuse them although they
  read the taxonomy, and no association page shows them.
- **Use.** «التوزيع على المسارات» on the unit manager's and the supervisor's dashboards: submitted
  requests in the user's scope per track, through the request's programme (a programme in several
  tracks counts in each), with the open ones, largest first, and «غير مصنّفة» in gold for programmes
  in no track. The card is drawn on the green band with its pattern
  (white bars, gold for «غير مصنّفة») so it stands apart from the white dashboard cards (owner's
  request).

**D-120 The unit manager edits the supervisor's evaluation (2026-10-30, owner's request).** While a
request waits for the unit manager, «تقييم المشرف» has «تعديل التقييم»: the same compact criteria
list (✓ / ✗, notes on request) and «ملاحظة المراجع الفني», pre-filled. The manager changes the
criteria and the note, never the supervisor's signature; the evaluation keeps who edited it last
and when («عدّله …» on the card, «عُدّل تقييم المشرف» in «سجل الطلب»), the change is audited with
before and after, and the supervisor is notified. After the decision the evaluation can no longer be
edited. The manager then approves with their own signature as before (D-117).

**D-121 Programme and initiative descriptions on «طلب جديد» (2026-10-30, owner's request).**
Associations often could not tell which programme and initiatives their project belongs under: the
strategy outline gives only programme goals and short initiative names. Each programme and
initiative now has a plain-language description (`prisma/seed/taxonomy-descriptions.json`), written
from those names and goals as a draft for the Presidency to review in the admin taxonomy editors.
The seed writes a description only where none is set (`npm run db:seed:descriptions` on an existing
database), so later edits are kept. The first step of a new request shows each programme's
description on its card (first lines) and in full above its initiatives, each initiative's
description under its name, and the initiative search also matches descriptions. No external AI
service is used.

**D-122 Electronic seals and QR verification replace the drawn signatures (2026-10-30, owner's
request, revising D-116 and D-117).** The owner wants a systematic, government-grade signature
instead of a signature drawn with the mouse, unique to each request and checkable by scanning.
- **Signing.** The supervisor («توقيع وإرسال إلى مدير الوحدة») and the unit manager («توقيع واعتماد»)
  still confirm with their password, which is checked and audited as before. The drawing box is gone.
  The server then seals the signing: a statement in canonical JSON (kind, serial, request, signer's
  id, name and role, time, the SHA-256 fingerprint of the request's content, of the evaluation, and
  for an approval the supervisor's seal it approved and the verification code), signed with an
  Ed25519 key that only the server holds (`SEAL_PRIVATE_KEY` in `.env`, made by
  `npm run seal:keygen`). Each seal has a serial number `RFD-SIG-<hijriYear>-<seq>`
  (`request_seals`, `seal_counters`). A bulk approval seals every request separately.
- **Content fingerprint.** The request's reference, association, programme and initiatives (by id),
  its fields and dates, and each file's current version with its SHA-256. Ids rather than names, so
  renaming a programme or association leaves documents valid; any change to the request does not.
- **The document.** The signature lines show «موقّع إلكترونيًا» with the seal number for the
  supervisor and the unit manager; an approved request carries one QR code, unique to it, linking to
  `/verify/<code>`, with the code (12 Crockford base32 characters, `XXXX-XXXX-XXXX`) printed under it
  and a sentence on how to verify. The dashed «الختم الرسمي» circle is removed. The association's
  copy carries the same seals and QR code (owner's choice); the evaluation itself stays staff-only.
- **Verification.** `/verify` is public (owner's choice): type the code or scan the QR code with the
  phone camera (the browser's `BarcodeDetector`, `jsqr` where it is missing, e.g. iPhone). The result
  re-checks the seals' signatures, that the request is still approved under that approval, and that
  its content and evaluation still match the fingerprints: «وثيقة صحيحة وسارية», «الوثيقة لم تعد
  مطابقة» (changed after approval), «الوثيقة لم تعد سارية» (returned or decided again), «تعذّر
  التحقق من الختم الإلكتروني» (altered seal), or not found. The public answer is minimal (reference,
  association, project, programme, approval date, signers and seal numbers); staff also see the key
  id, the seal digest and a link to the request. Every check is audited (`document.verified`) and
  limited to 30 per address per ten minutes. «التحقق من وثيقة» is in the unit manager's and the
  supervisor's navigation and in the public footer.
- **Existing data.** The migration drops the drawn signatures; `npm run seal:backfill` seals the
  earlier evaluations and approvals, dated as signed, against the requests as they stand.
- **Limits.** This is a strong system seal, not yet a qualified digital signature under the
  Electronic Transactions Law; that needs a certificate from the National Center for Digital
  Certification. The key is a single setting, so it can later move to an HSM or such a certificate.
  Replacing the key makes earlier documents fail verification; keep it backed up.

**D-123 The association chooses the track and the request type; supervisors cover tracks
(2026-10-30, owner's request).** Associations kept choosing the wrong programme and initiatives, so
they no longer choose them. A new request starts with the project's name, «المسار المستهدف» (one of
the tracks, D-119, now shown to associations with their descriptions) and «نوع الطلب» (a new list,
`RequestType`, managed by the super admin under «أنواع الطلبات»: add, edit, pause, archive; the
migration loads the design handoff's three). The form follows the handoff: name, track, type and
description are required; goals and outputs, expected beneficiaries, period, estimated budget
(SAR), KPIs, partners and supporting files are optional. Initiative requirements no longer apply to
new requests; requests submitted before keep their recorded snapshot. «الفئة المستهدفة» and «مكان
التنفيذ» are no longer asked and show only where filled. Supervisors are assigned to tracks
(`SupervisorTrack` replaces `SupervisorProgram`; the migration gives each supervisor every track
linked to one of their programmes): auto-assignment, reassignment and the supervisor's read scope go
by the request's track. On the request page the staff see the track, the type and the programmes of
that track; classifying the request under a programme and initiatives of its track is optional and
uses the existing scope dialog (D-116); a request can be approved without it. Existing requests got
the first track (by number) linked to their programme and «اعتماد مشروع/برنامج». Dashboards count
requests per chosen track; «حسب البرنامج» counts classified requests only. Seals made from now on
(version 2) also cover the track, the type and the new fields; version 1 seals are still checked
against what they covered. This supersedes the association's choice in D-083, D-102 and D-115.

Later the same day (owner's review of D-123): «تقديم طلب جديد» opens the form directly at «عن المشروع»
(name, track, type, description, goals); the draft is created on the first «التالي» with what was
typed, and the address stays /new so the form keeps its state. Required at submission: name,
track, type, description, goals and outputs, «الفئات المستهدفة» (free text, one group per line, not
a number), estimated budget, start and end dates; KPIs and partners are optional. The start date may never be before
today (the calendar greys out earlier days, a save refuses a newly typed past date, and every
submission, resubmissions included, checks it; this replaces D-078's first-submission-only rule),
and the end date may not be before the start. Any value refused on saving or sending opens its step
and puts the cursor in the field.

**D-124 Notices without the box; pop-ups in the centre (2026-11-01, owner's review).** The owner
found the notices generic: every message was the same tinted box with a side rule, an icon and a
bold title. After two rounds of rendered options the owner chose the «brand strip»: no box, tint or
icon, a diamond before the title as in card headers and the text indented under it, colour on the
diamond and title for success, warning and danger (information stays gold). On the page canvas
or in the page head a notice sits in a plain white card, so it does not float (owner's follow-up;
inside cards and dialogs it needs none). Fewer notices: one-time
confirmations moved to the pop-up (form saves through `useActionForm`, `ConfirmDialog` actions now
showing the action's own message and nothing on a refusal, the copied requirements, the discarded
draft, and «تم إرسال طلبكم بنجاح», which now carries the reference number so the request page no
longer repeats it); a form's refusal is plain red text (`<FormError>`); short notes (the profile's
contact note, archived programme or initiative, no target initiatives) are plain text. Notices that
need attention or give lasting context keep the strip (returned, accepted and draft requests,
awaiting approval, unassigned or overdue, the seal, the wizard's completeness, taxonomy states,
one-time passwords, the Nafath simulation, the first-sign-in change, rejection reasons). Pop-ups
(D-111) moved from the bottom corner to the centre of the screen over the dimmed page, one at a
time, with an animated status badge (ring, then tick) the owner asked to be larger (72px); they
close with «حسنًا», Esc, a click outside or after six seconds. Top-centre and a floating card
without dimming were rejected. Same review: the «برامج هذا المسار» dialog went blank after choosing
an initiative low in the list, because each row's hidden checkbox was positioned against the dialog
and focusing it scrolled the frame; rows are now `relative` and the dialog frames clip instead of
hiding overflow.

**D-125 Larger text for older readers; table columns separated; manager dashboard order
(2026-11-01, owner's review).** The platform's users include older people, and the owner found the
text small. After comparing four rendered sizes, they chose a mix of «everything larger» and «small
text raised»: the root size is 125% in every area (it was 100%, and 112.5% in the association area),
and no running text is set below 0.875rem (`t-caption`, `t-label`, `text-xs` and `text-2xs`; the
0.8125rem one-offs became `text-sm`; only count badges and avatar initials stay smaller). The «حجم
الخط» control keeps three steps, now 125%, 137.5% and 150%; printing stays at 100%. This replaces
D-102's one-step-larger association area. Data tables draw a hairline between columns so each field
reads as its own cell. On the unit manager's home, «الطلبات حسب البرنامج» and «التوزيع على المسارات»
come first, then «طلبات تجاوزت مهلة المراجعة» and «توزيع الطلبات حسب الحالة».

**D-126 Owner's review of 2026-11-02: assignment screen removed, tracks at registration, Hijri-only
table dates, Nafath hidden.** (1) The unit manager's «الإسناد» screen, its navigation item, the gold
«إسناد الطلبات» button and every dashboard link to it are removed. Automatic assignment on submission
(D-082) and «إعادة إسناد» on a request and in bulk on the lists stay. (2) The dashboards lose
«طلبات تجاوزت مهلة المراجعة» (manager and supervisor) and the manager's shortcut tiles; the key
figure «متأخرة عن المهلة» stays. The super admin's home gains «الطلبات حسب البرنامج» and «التوزيع على
المسارات» under the key figures. (3) Registration step 3 lists the tracks instead of the programmes
(`AssociationRegistration.trackNumbers`; `programNumbers` is kept unwritten, its rows were backfilled
to tracks through `TrackProgram`). Approval copies the tracks to the new `AssociationTrack` join, and
the super admin edits them on the association's page («مسارات الجمعية», audited as
`association.tracks_updated`). An association files new requests only in its tracks; with none recorded
it cannot file one («لم تُحدَّد مسارات جمعيتكم بعد»), which applies to associations created by the
admin until their tracks are set. Drafts keep a track chosen before. (4) Dates in table cells are Hijri
with the time, without the Gregorian date (`<DateDisplay variant="hijri">`); dates outside tables are
unchanged. (5) Sign-in through Nafath is hidden (`NAFATH_ENABLED` in the login form, the mock flow kept),
and «نسيت كلمة المرور؟» sits centred under «تسجيل الدخول». (6) The registration wheel opens the slice
in view to 110° (the others share the rest) so its quote fits; the home page's photo beside «عن المنصة»
starts at the paragraph and ends with the track cards.

**D-127 Owner's review of 2026-11-02, second round: registration in four steps, track limit dropped,
completeness check and drafts hidden, supervisor queue tabs, «new request» banner.** (1) Registration
no longer has «مجالات العمل»: four steps (welcome, association, officer and account, values and
pledge). The owner chose to drop D-126's track limit rather than have someone set tracks, so
associations file requests in any active track again; `AssociationTrack`,
`AssociationRegistration.trackNumbers`, the admin's «مسارات الجمعية» panel and the no-tracks block are
removed (migration `20261102180000_drop_association_tracks`). (2) From xl the registration step list
sits against the start edge and the form takes the width up to the wheel; the value cards use two
columns until 2xl. (3) «فحص الاكتمال» runs within the submission (D-123) and no request waits in it, so
staff no longer see it: the request history leaves out the draft and the completeness check, the
request stepper has three steps (four for staff), and status filters, counts and the status chart omit
it (totals still count any such request). The officer's own list keeps «مسودة». (4) The supervisor's
«طلبات قائمتي» has two tabs: «الطلبات الأخيرة» (newest submission first) and «ذات أولوية» (returned or
past the review deadline, nearest deadline first; list param `priority=1`). (5) `Request.reviewerOpenedAt`
records the assigned supervisor's first opening of a request; it is cleared on assignment, reassignment
and resubmission. The supervisor's home shows «… جديد بانتظار مراجعتك» with «مراجعتها الآن» while any
are unopened (list param `unopened=1`). It is view state, not audited; existing requests were marked
opened by the migration.

**D-128 Owner's review of 2026-11-02, third round: readable key figures, unassigned requests, a lighter
request side column, measures required.** (1) Key-figure labels wrap to two lines and captions wrap
instead of being cut with an ellipsis; a row of six is three by three below 2xl. (2) The unit manager's
notice about unassigned requests gains «عرض غير المسندة», and the «غير مسندة» figure links to the same
list (`supervisor=none`). That filter now counts open requests only, so the list matches the figure. The
notice's sentence follows what it reports. (3) The staff request page loses «سجل الاطلاع والتدقيق»
(the `requests.auditTrail` permission is removed; the entries stay in `/admin/audit`) and the
«الإسناد» card. The supervisor stays in the key facts, marked «(حساب معطل)» when disabled. Reassigning
is done from the requests lists only, which narrows D-126. (4) «سجل الطلب» no longer repeats the
supervisor's signed evaluation, which «تقييم المشرف» shows; changes to it are still logged.
(5) «مؤشرات القياس» is required at submission («مؤشرات القياس مطلوبة.»); drafts and returned requests
without it are stopped by the completeness check. Plural labels take «مطلوبة». (6) Dashboard card tabs
share the card's whole width.

**D-130 Owner's review of 2026-11-03: tables, «جديد», «بعد التعديل», notifications and fixes.**
(D-129 is held by the layout-B trial on `redesign/request-page`.) (1) Tables: the whole row opens the
record (`Tr linked` with the row's one link stretched over it, `ROW_LINK`); other controls in a row sit
above it. Sort arrows are gone (`SortHeader` removed; lists keep their default order). The requests
table loses its checkboxes, the selection bar and the hover decision icons: every decision is taken on
the request page. Reassigning by hand is gone with them (the owner chose no reassigning); the service
stays for tests and later use. (2) «جديد»: `RequestSeen` records when each user last opened a request
and `Request.lastActivityAt` its last action (submission, decision, evaluation, classification,
message). A row shows a soft-pulsing green «جديد» until the viewer opens it, and again after someone
else's next action; drafts never. The migration marks what existed as seen. (3) Acting on a request
deletes the actor's own notifications about it (`recordRequestAction`, inside the action's
transaction), whether or not they were opened from the bell; `Notification.requestId` names the
request (backfilled from the link). The bell's live stream refreshes the open page when something
arrives, and request actions call `refresh()` as well as revalidating. (4) «بعد التعديل»:
`Request.resubmittedAt` is set when a returned request is sent again. While it is under review the unit
(supervisor, manager, super admin) sees it as «بعد التعديل», with its own figure and filter
(`status=RESUBMITTED`); it is reviewed exactly like «قيد المراجعة». The association keeps «قيد
المراجعة». No new row in `request_statuses`: the lifecycle is unchanged. (5) Key figures: the first is
green (the «الطلبات المرسلة» style) on every page, and on status figures the chosen one becomes green.
(6) Supervisor: «قائمة أعمالي» is removed (its address redirects) and «الطلبات» is renamed «قائمة
الطلبات»; «مراجعة الطلب التالي» is removed; the home is «لوحة المشرف». Super admin: «طلبات التسجيل»
leaves the navigation (the page stays reachable by address). «المستخدمون حسب الدور» is a ring chart.
(7) Every event date shows its time (`DateDisplay` shows it by default; `dateOnly` for calendar dates
such as a project's start and end). (8) Fixes: a new request's supporting files appear in the review
(after the first save the form continues on the draft's edit page, `?step=`); a reference typed or
copied in Arabic-Indic digits with direction marks is found (`normalizeSearch`); a user who opens
another role's area (for example a `next` left by the previous account) is sent to their own home
instead of the 403 page; the homepage photo keeps its square shape at any text size. (9) Password
fields on sign-in, reset and change have the show/hide eye. The help button on the public pages is a
labelled «المساعدة» pill and its answers follow the current four-step registration. «ربيع الآخر»
stays: it is the Umm al-Qura name (owner's choice).

**D-131 Owner's review of 2026-11-03, follow-up: no self-registration, a fresh new request, green lead
figure.** (1) Associations no longer register themselves: `REGISTRATION_OPEN` (src/config/features.ts)
is off. The registration and status pages redirect to the home page, the public registration actions
refuse, and every «تسجيل جمعية» entry is gone (home, header, footer, sign-in page, help answers, which
now cover joining through the unit, signing in, sending and following requests). The super admin adds
associations; applications received earlier stay reviewable at `/admin/registrations`. (2) With Cache
Components a page left behind keeps its state, so «تقديم طلب جديد» reopened the draft created on the
previous visit. The new-request form now starts afresh each time it is opened (`FreshOnReturn`). (3)
The green first figure (D-130) showed white on white because the tile's white background came later
in the stylesheet; figure colours are now chosen as one set (`FIGURE_TILE` or `FIGURE_LEAD`).

**D-132 Owner's review of 2026-11-03, second follow-up: platform figures for the admin, centred
donut, red «جديد».** (1) The supervisor's «مقبولة» figure opens the request list filtered to approved
requests, like every other figure. (2) The super admin's home band shows the platform's own figures
instead of reference-data counts: all requests, under review (with returned), overdue, approved (with
not approved), active associations and active users. Programme, initiative and objective counts stay
on the taxonomy pages. (3) «المستخدمون حسب الدور»: the ring is centred and its legend sits under it.
(4) The «جديد» row badge is red (`st-bad`) so it stands out from the green status of approved rows.
(5) The figures of list and detail pages (users, associations, taxonomy, settings, audit, ...) now
look like the dashboards' figures: `<BandFigures>` draws through `<KpiRow>`, so every figure has an
icon tile (required), a tone and a caption, and links to its filtered list where one exists (active,
inactive and officer-less associations; active supervisors and officers). `KpiTone` gains `neutral`.

**D-133 The product name is dropped; the logo is the Presidency's (owner's decision, 2026-11-03).** The
platform no longer has a product name of its own; it goes by the unit's name (`brand.unitName`, D-158), replacing `brand.productName` and `brand.systemName`. Logos stay wherever they
were (header, login panel, footer, print letterhead, favicon, browser notifications), all showing the
Presidency's logo through `brand.logo` and `<Logo>`. The header shows the logo and, from lg, the name.
The form card on the login page loses its product-name eyebrow, which would only have repeated the
name beside the panel; the letterhead loses its product line; the document's footer and seal note name
the unit. (The two forms of the unit's name, short and full, became one official name in D-158.) The former product name first survived as an internal code name; D-158 removed it.

**D-134 Hijri dates only; the page head mark; figures follow the filter (owner's review, 2026-11-03).**
(1) The platform shows Hijri dates only: the Gregorian date is removed from `<DateDisplay>` (whose
`variant` goes with it), `<BandDate>`, the request pages and the print document, replacing the
«Hijri first, Gregorian smaller» rule of the brief. Date entry follows: `<HijriDateInput>` picks day,
month and year from selects, because browsers have no Hijri calendar; it replaces the native pickers
in the request wizard and the audit filter. A hidden input still submits YYYY-MM-DD, and dates are
still stored in UTC, so the server's rules and existing data are unchanged. (2) The page head's faint
arch was briefly replaced by the former product mark; at the owner's request the ogee arch is back
(`<ArchOutline>`, 7% opacity), so the name no longer shows anywhere (D-133 holds in full). (3) Figures that filter their own page's table now show which filter is on:
`<BandFigures params>` turns the matching tile green instead of always the first
(`selectedFigureIndex`), as the request lists do (D-130). Applies to associations (admin, manager),
users and registrations, whose tiles become links; the first tile links back to the unfiltered list.

**D-135 The dev server cannot start behind the schema (owner's request, 2026-11-03).** Pages kept failing
with Prisma errors after schema changes, for two reasons. Nothing applied new migrations or regenerated
the client when the code changed, so code could ask for columns the database or client did not have.
And `src/server/db.ts` kept one client on `globalThis` across hot reloads, so a regenerated client was
ignored until a restart. Now `npm run dev` first runs `prisma migrate deploy` and `prisma generate`
(`predev`) and stops with the error if they fail, `npm run db:migrate` also regenerates, and `db.ts`
replaces the cached client when the generated class changes. `migrate deploy` only applies pending
migrations and never resets data. A migration added while the server runs still needs `npm run db:deploy`.

**D-136 One «تقديم طلب جديد» on screen (owner's review, 2026-11-04).** The association home and «طلباتي»
showed the gold button twice on wide screens, in the navigation bar and in the page head. The navigation
bar's stays, because it is on every page of the area. The page head's now shows only below `lg`, where
the bar is hidden and the bar's button sits inside the phone menu, so phones keep it in view. The button
in the empty states stays: it is the next step of an empty list.

**D-137 «التحقق من وثيقة» is a gold button on the green bar (owner's review, 2026-11-04).** For the admin,
the unit manager and the supervisor it moves out of the user menu to the end of the navigation bar, as a
gold button beside any other call-to-action, on every page of their areas. Below `lg`, where the bar is
hidden, it is a gold button at the top of the navigation drawer. This adds to the gold rule in
docs/DESIGN.md. Association officers still reach the page from the public footer only, as before.

**D-138 One compact card for where a request belongs (owner's review, 2026-11-04).** The two-part card
under the stepper (D-118, D-123) was too heavy for staff who already know the programmes. It is now one
card, one line per item: the track and request type, then the chosen programme and initiatives, with
«تعديل». Programme descriptions and the explanatory sentence are gone. Until a programme is chosen the
card lists the names of the track's programmes; afterwards only the choice. Replaces «always every
programme of the track» in D-123. Classifying stays optional.

**D-139 The supervisor recommends, the unit manager decides (owner's request, 2026-11-04).** Replaces the
direct return and reject of the supervisor (D-070, D-116).
- **Supervisor.** Three buttons: «التوصية بالقبول», «التوصية بالإعادة للتعديل», «التوصية بالرفض». Each opens
  the same evaluation (criteria, note, password, seal; owner's choice), with a required reason for
  return and reject. The request then moves to the unit manager (`reviewStage` MANAGER). The supervisor
  can no longer decide anything directly. The recommendation and reason are stored on the
  `RequestEvaluation` and are in the evaluation seal's statement; `evaluationDigest` is unchanged, so
  existing seals still verify. Evaluations made earlier count as recommending acceptance, the only
  way they could reach the manager.
- **Unit manager.** Sees the recommendation and reason in «القرار» and on the list rows, and may accept,
  return or reject whatever was recommended. The button matching the recommendation reads «تأكيد …».
  The supervisor's reason is offered for a return or rejection and may be changed before it reaches the
  association; it is never carried into an approval's note. A final acceptance is always signed and
  sealed (D-117, D-122), also when it overrules a return or a rejection.
- **Waiting.** The manager decides only after the recommendation (owner's choice; replaces «return and
  reject at any time»). **Exception, not asked for by the owner:** with no assigned or active supervisor nobody can
  evaluate the request and there is no screen to reassign it, so it would be stuck; the manager may
  then return or reject it, not accept it.
- **Association.** Sees «قيد المراجعة» and gets no notification until the manager decides (owner's choice).
- The lifecycle table still lists the supervisor on the three transitions; `decisions.ts` refuses
  them, as it already did for approval since D-116.

**D-140 A Hijri calendar instead of three selects (owner's review, 2026-11-04).** `<HijriDateInput>` is now a
field showing the chosen date that opens a month calendar (Umm al-Qura; the week starts on Sunday; today
is marked; dates before `min` are disabled), with month and year selects and arrows to move, «اليوم» and
«مسح التاريخ», and arrow keys between days. Used in the request wizard and the audit filter. It still submits
YYYY-MM-DD through a hidden input, so storage and the server's rules are unchanged (D-134).

**D-141 The end date is controlled by the start date (owner's review, 2026-11-04).** In the request form the
end date's calendar stays closed until a start date is chosen, and offers only the days from the start date
to five years after it, the period the completeness check already enforces (`MAX_SPAN_DAYS`). A new start
that leaves the end outside that period clears the end and says so. The same day stays allowed, as on the
server. The server's rules are unchanged.

**D-142 A corrected field drops its error (owner's report, 2026-11-04).** After a refused save or send, a field's
message stayed until the next save or send, so a correct end date still showed «مدة التنفيذ تزيد على خمس سنوات».
Changing a field in the request form now removes its message, and the refused-send banner when nothing is left;
the server checks again at the next save or send. The calendar did not fire the form's input event, so a picked
date was not saved on leaving the field as other fields are (D-140); it now is.

**D-143 The supervisor's home lists the same requests as «قائمة الطلبات» (owner's report, 2026-11-04).** «الطلبات
الأخيرة» read only the open requests assigned to the supervisor, so the latest requests of their tracks did not
appear on the home page although «قائمة الطلبات» showed them. The tab now reads the same requests as that page,
newest first, up to eight, with «جديد». The card is «طلبات برامجي». The button reads «مراجعة» on a request
assigned to the supervisor and under review, «عرض» otherwise. «ذات أولوية» stays the supervisor's own requests.

**D-144 The supervisor role acts on its tracks, not only the assigned user (owner's decision, 2026-11-04).**
Replaces «only the assigned supervisor» in D-070 and D-116. Any active supervisor of a request's track may
choose its programme and initiatives and send the signed recommendation. Requests are still assigned
automatically, for workload and notifications. The first to sign wins (a conditional update); if that is not the
assigned supervisor, the request moves to the signer, recorded in the assignment history and audit, and the
previous supervisor is told, so later notifications and a resubmission reach whoever reviewed it. A programme
change by another supervisor also tells the assigned one. New-request notifications, the «new request» banner and
«ذات أولوية» still follow the assignment. The unit manager's exception in D-139 now applies only when the
track has no active supervisor.

**D-145 Direct return and reject stay; «تقييم واعتماد» holds the recommendation; the supervisor chooses the programme
(owner's correction of D-139, 2026-11-04).**
- **Two paths.** Wrong or incomplete data: on the request page a supervisor of the track returns or rejects
  directly, with a reason, straight to the association, without the unit manager and without an evaluation. Otherwise
  «تقييم واعتماد» opens the criteria, and inside it the supervisor chooses «التوصية بالقبول», «التوصية
  بالإعادة للتعديل» or «التوصية بالرفض», signs, and the request goes to the unit manager, who takes the final decision.
  This replaces the three recommendation buttons and the removal of the direct path in D-139. A direct decision
  by another supervisor of the track moves the request to them, as in D-144.
- **Unchanged.** The manager still decides only after the evaluation (exception in D-139 and D-144).
- **Programme.** The association never chooses the programme: the card shows the track it chose and the track's
  programmes until a supervisor chooses a programme, then its initiatives, in that order in the dialog. A
  migration clears the programme and initiatives that requests from before D-123 still carried, on open
  requests no supervisor has evaluated or classified. Decided requests and those with the manager keep theirs, as
  their seals cover them.

**D-146 «سجل الطلب» shows who did what (owner's report, 2026-11-04).** The unit manager could not see in the log what the
supervisor had done. For the staff it now also lists every evaluation (who, the recommendation, the reason, the
criteria met and the reviewer's note, across resubmissions) and every assignment (automatic, reassigned, or taken over
by another supervisor), shows each actor's role, and says whether the manager's decision followed or overruled
the recommendation. This reverses «not repeated here» in D-128. The association's own timeline is unchanged.

**D-147 Clean showcase data for demos (owner's request, 2026-11-04).** `npm run db:seed:showcase` (`CONFIRM_SHOWCASE_RESET=yes`) deletes every
request with its history, the notifications and the association registrations, keeps accounts, associations, taxonomy,
templates and settings, and writes realistic requests in every state of the review, with real seals that it checks
before committing. Audit rows stay (append-only), with one row recording the reset. Requests carry no attachments.

**D-148 A rich demo dataset, and a one-time purge of the test audit log (owner's request, 2026-11-04).** `npm run db:seed:rich-demo` (`CONFIRM_RICH_DEMO_RESET=yes`) replaces the test deployment's data with the requests of the foundation's strategy document (مؤسسة تعظيم البلد الحرام) and of illustrative associations, in every state of the review, with real seals and real Word attachments. It keeps `admin`, the foundation's record and logo, taxonomy, templates and settings. New accounts use `DEV_USERS_PASSWORD`. The test typing the owner wanted gone survived only in `audit_logs`, so this script also deletes the audit rows: an owner-requested exception to the append-only rule, for test deployments only, with a dump taken first. No application code path deletes audit rows. Budgets, decisions, comments, licence numbers and every person's name are illustrative; initiative 7 of the document is blank, so its request stays a short draft.

**D-149 Associations register through a link the super admin issues (owner's request, 2026-11-05).** Replaces the
self-registration of D-094 (closed by D-131) and the direct «جمعية جديدة» form for new associations.
- **Super admin.** «جمعية جديدة» asks for six fields: اسم الجمعية، المسؤول الأول، المسؤول الثاني، موقع الويب (optional)،
  البريد الإلكتروني، رقم الترخيص. The creation date is the system's. «تأكيد وإنشاء الرابط» records an
  `AssociationRegistration` in the new status `INVITED` and shows its link (`/register/<token>`, 256 random bits),
  which stays on the registration's page to copy again. The licence and email must not belong to an association, an
  account or another open (`INVITED`/`PENDING`) registration.
- **Validity.** `registration.inviteHours` (default 48, 1 to 720, in «الإعدادات»). On a waiting registration the
  super admin can set a new validity from now («تعديل مدة الصلاحية», which also reopens an expired link) or withdraw
  the link («إلغاء الرابط», which moves it to «المرفوضة» and frees the licence and email). The link stops working when
  it expires, when it is withdrawn and once the association has sent the form (single use). The token is kept in the
  database in clear, at the owner's request to see the link again; it is never written to the audit log.
- **Association.** The link opens the former registration journey in five steps. The super admin's fields are shown
  locked. The association adds classification, founding year (optional), phone, website (only when none was given),
  logo (optional), the service site and places, the officers' mobiles (the second optional), the letter («الخطاب»,
  PDF only, at most 10 MB, required) and the pledge. Uploads go through `/api/registration/logo` and
  `/api/registration/letter`, which accept only an open link and bind the staged file to that registration.
- **Service places.** Only the two sites of the Presidency's map «أماكن تقديم الخدمة»: the association chooses مكة
  المكرمة (المسجد الحرام) or المدينة المنورة (المسجد النبوي), then at least one of that site's places
  (`src/lib/service-places.ts`). The site sets the association's city and region on approval.
- **Officers and account.** The two officers' names are for the record. One account is created on approval: its
  sign-in name is the association's email (the sign-in page and «نسيت كلمة المرور» accept an email as well as a
  username), its name is the first officer's, and its password is temporary, shown once to the super admin, and
  must be changed at first sign-in. A username is still derived from the email for the admin screens. No email is
  sent yet: the super admin passes the link and the password on.
- **Follow-up.** «متابعة طلب التسجيل» (`/register/status`) is back, with its footer link; it finds a sent application
  by reference and licence number, and names the email to sign in with once approved. The bare `/register` leads to it.
- **Admin.** «طلبات التسجيل» joins the admin navigation, with a «بانتظار الجمعية» tab and figure; the request page
  shows the service places, both officers and the letter (download for the super admin only); the association's page
  shows the same under «من طلب التسجيل». Applications sent through the old self-registration keep their chosen
  username and password on approval.

**D-150 Request numbers start with PRH; the number stays on screen after sending (owner's request, 2026-11-06).**
(1) Request references are `PRH-<hijriYear>-<seq>` (were `RF-…`) and seal serials `PRH-SIG-<hijriYear>-<seq>` (were
`RFD-SIG-…`). Numbers already issued are not renamed: the reference is inside each seal's signed content digest and the
serial inside its signed statement, so renaming them would make existing sealed documents fail verification. The
demo scripts (`db:seed:showcase`, `db:seed:rich-demo`) issue PRH numbers when run again. (2) When an association sends or
resends a request, the pop-up shows the request number large with a copy button and stays until «حسنًا» (no six-second
timer, no closing by a click outside): `toast(..., { persist: true })`. Other pop-ups are unchanged.

**D-151 The association chooses the track, the programme and its initiatives again; goals from the strategy;
target groups with numbers; «أخرى» (owner's request, 2026-11-06).** Supersedes the association side of D-123 and D-145
(the supervisor may still change the programme and initiatives in review, D-116).
- **Order in «عن المشروع».** «المسار المستهدف» (تصنيف المستوى ب), then «البرنامج» (the programmes that track covers;
  disabled until a track is chosen), then «المبادرات» (one or more of the programme's open initiatives, as
  checkboxes). Changing the track drops a programme it does not cover; changing the programme drops the initiatives
  and goals. All three are required at submission (`program_missing`, `initiatives_missing`, and the existing
  `program_unavailable` / `initiative_unavailable`). A programme or initiative archived since it was chosen stays
  on the request's edit form, but the submission asks for an available one.
- **Tracks.** The Presidency's classification sheet («التصنيف المقترح لرئاسة الحرمين») has seven level-B entries;
  the migration adds the two missing ones as tracks 6 «الترجمة بالحرمين الشريفين» and 7 «المكتبات بالحرمين الشريفين»
  (descriptions from the sheet), and, for now, links every track to every programme. The super admin narrows the
  links in «المسارات».
- **«الأهداف والمخرجات المتوقعة».** No longer typed: the association ticks goals of the chosen programme
  (`ProgramGoal`, from «ملامح الاستراتيجية»). Stored as before in `goals`, one goal per line, so the request page,
  the print and the seal read it unchanged. Lines from before D-151 that are not programme goals stay ticked on
  the form until unticked.
- **«الفئات المستهدفة».** One row per group with «العدد المستهدف» (its measurement figure) and «إضافة فئة» for more.
  Stored in `expectedBeneficiaries` as «الفئة — العدد» lines (`formatTargetGroups` / `parseTargetGroups` in
  `src/lib/requests.ts`); a group without a number blocks submission (`target_group_count_missing`).
- **«نوع الطلب».** The super admin already adds types in «أنواع الطلبات»; a type can now be marked «تكتب الجمعية
  نوع طلبها بنفسها» (`RequestType.requiresDetail`). Choosing such a type shows a text field
  (`Request.requestTypeDetail`, required at submission, `request_type_detail_missing`); screens show
  «أخرى: …». The migration adds «أخرى» with the flag, last in the list.
- **Seals.** Version 3 also covers `requestTypeDetail`; versions 1 and 2 are checked against what they covered.

**D-152 Owner's review of 2026-11-12: password rules shown, goals and groups as tables, several programmes,
programme changes told to the association (2026-11-12).**

- **Password rules.** «تعيين كلمة المرور» and «تغيير كلمة المرور» list the rules under the new password
  (`PASSWORD_RULES` in `src/lib/validation/auth.ts`, `NewPasswordFields`) and tick each as it is typed, with the
  confirmation match. The server checks the same rules (`newPasswordSchema`); nothing changed in the policy.
- **Goals and target groups as tables.** «الأهداف والمخرجات المتوقعة» (goal | measure) and «الفئات المستهدفة»
  (group | number, with a total) render through `GoalsTable` / `TargetGroupsTable` on the form's summary step,
  the association's request page, the staff's request page and the print. Storage is unchanged.
- **Acceptance criteria.** «اكتمال مصفوفة الصلاحيات والمسؤوليات» and «ارتباط البرنامج بأحد الأهداف الاستراتيجية
  السبعة» are retired; three criteria remain. Older evaluations keep the retired keys in their stored (sealed)
  criteria; the screens list the current ones only.
- **Several programmes.** The association ticks one or more programmes of its track and, under each, one or
  more of its initiatives; the staff's «البرامج والمبادرات» dialog does the same. No schema change: the first
  programme stays `Request.programId` (the main one, used by the dashboards' per-programme counts) and the
  others are the programmes of the chosen initiatives, so the sealed initiatives fix them too and the seal
  version is unchanged. Each programme needs one of its initiatives at submission and in the staff dialog. A
  programme ticked without any initiative is not kept when the page is reloaded. The list filter by programme
  matches any of a request's programmes.
- **Programme changes told to the association.** When the unit changed the programmes or initiatives during the
  last review, the decision's notification says so («اعتُمد طلبكم مع تعديل في البرنامج أو المبادرات», and the
  same for a return), and the association's request page shows what it chose beside what was decided, by name
  only; the staff's reason for the change stays internal. Nothing is shown while the request is under review.
- **«نوع الطلب» on the staff's request page** is framed on the title line of «بيانات المشروع» instead of the
  track card.

**D-153 Associations may register themselves again (owner's request, 2026-11-25).** Reopens the public
«تسجيل جمعية» closed by D-131, on top of the links of D-149. The entries are back on the home page, the header, the
footer, the sign-in page and the help answer. `/register` opens the same five-step journey; its first step asks for
the six fields of the super admin's «جمعية جديدة» (same uniqueness checks, a honeypot, five starts per hour per
client), and «ابدأ التسجيل» opens the association's own link (the address bar moves to `/register/<token>`) (`startSelfRegistration`: `invitedById` null, audit `registration.started` without actor);
the journey, the letter, «متابعة طلب التسجيل» and the super admin's review and approval are unchanged. Starting again
with the same licence and email reopens the open link instead of refusing, so closing the page does not hold the
licence until the link expires. The registration page shows «بواسطة الجمعية من الموقع» for these.

**D-154 Associations sign in with their licence number; one officer, with a national ID (owner's request, 2026-11-25).**
- **Sign-in.** The account created on approval has the licence number as its username, so the association signs in
  with «رقم الترخيص» and its password; it never chooses a username. The sign-in and «نسيت كلمة المرور» fields read
  «رقم الترخيص أو اسم المستخدم» and accept Arabic-Indic digits; an email still works. Better Auth's minimum username
  length drops to 1, since a licence may be short. A licence already used as someone's username is refused when the
  registration is created. The email stays required, for contact and password recovery. Accounts approved before
  keep the username they had.
- **One officer.** «المسؤول الثاني» is gone from the super admin's «جمعية جديدة», the public first step and the
  journey; older applications still show theirs. The officer step («مسؤول الجمعية») asks for the officer's national
  ID or iqama (ten digits starting with 1 or 2, required) and phone, says that the account signs in with the licence
  number, and the ID is refused if it belongs to an account. The ID is copied to the account on approval, so the unit
  knows who is behind it. The super admin's registration page shows it.

**D-155 The association's request form checks each step before the next opens (owner's request, 2026-11-25).**
«التالي», and choosing a later step in the step list, first saves the draft and then runs the submission's own
completeness check on it (`checkRequestCompleteness`, read-only: no `CompletenessCheck` row, no audit). If anything
belonging to the steps being left is missing or wrong (required fields, programme and initiatives, goal measures,
target-group numbers, «أخرى» detail, dates in the past or out of order, required attachments), the move is refused:
a banner «لا يمكن الانتقال إلى الخطوة التالية قبل إكمال ما يلي:» lists the items, each field shows its message, and
the cursor goes to the first one. Going back is always allowed. Sending still runs the full check.

**D-156 Registration form and the super admin's list (owner's request, 2026-11-26).**
On the public registration form «التالي» and «إرسال طلب التسجيل» stay disabled until the step's required fields
are filled (the last step also needs the uploaded letter and the ticked pledge); the server still checks every step.
The page after sending says the request was sent, shows the request as sent, and asks the association to copy the
request number to look it up later with its licence number. In «طلبات تسجيل الجمعيات», «قيد المراجعة» now lists the
newest application first (it was oldest first), and an application shows the red «جديد» (D-132) until a reviewer
opens it (`AssociationRegistration.openedAt`, shared by all reviewers, not per user like `RequestSeen`: only the
super admin reviews registrations).

**D-157 MySQL on bare metal, no containers (DevOps request, 2026-11-30).**
The portal is deployed on a bare-metal Linux server with MySQL, so PostgreSQL, the `Dockerfile` and
`docker-compose.yml` are gone (supersedes the Docker Compose parts of D-001 and D-011). Prisma uses the
`@prisma/adapter-mariadb` driver adapter, which speaks MySQL. The migration history was squashed into
one MySQL baseline (`20261130120000_init`): there was no production data to carry over, and existing
development databases are recreated and reseeded. What changed because MySQL lacks a Postgres feature:
- Scalar lists (`allowedRoles`, `allowedMimeGroups`, `servicePlaces`) are JSON columns, cast where read.
  The unused legacy `programNumbers` column was dropped.
- Free text is `TEXT`; keys, foreign keys and indexed columns stay `VARCHAR(191)`, e-mails `VARCHAR(254)`.
- Advisory locks became row locks in `app_locks` (`lockName`), held until the transaction ends.
- Counters use `INSERT … ON DUPLICATE KEY UPDATE` and read the row back inside the same transaction.
- Transactions run at READ COMMITTED (`src/server/db.ts`), as under Postgres: the services read after taking a
  lock or claiming a row and must see what the previous holder committed. MySQL's default REPEATABLE READ
  let two simultaneous submissions pick the same supervisor (test in `requests-workflow.test.ts`).
- Search relies on the case-insensitive `utf8mb4_unicode_ci` collation the migrations give every table, instead of `mode: "insensitive"`.
- Live notifications (D-111) travel through an in-process event bus instead of `LISTEN/NOTIFY`, so the
  app runs as one Node process (it already had to, for the in-memory rate limits).
- Tests truncate every table with foreign-key checks off. `prisma migrate dev` needs a MySQL user that
  can create the shadow database.

**D-158 The unit's official name and address; the code name is gone (owner's request, 2026-12-01).**
The unit is officially «وحدة إشرافية للإشراف الفني على المنظمات غير الربحية», and that one name replaces
both earlier forms (the short «الوحدة الإشرافية على المنظمات غير الربحية» and the full one with
«بالحرمين الشريفين»): header, page titles, home hero, login panel, letterhead, document footer, emails.
`brand.unitShortName` is removed; `brand.unitName` is the only name. The login panel breaks it before
«على المنظمات». The unit's address, `nps@prh.gov.sa` (`brand.email`), is shown in the public footer.
Running text keeps «الوحدة الإشرافية» where it refers to the unit. The former product code name is
removed from the code and the documents: package name, comments, browser storage keys (`portal-theme`,
`portal-text-size`, `portal-contrast`; saved preferences reset once), dev-server globals, test folders,
the digit font's family name in the build script, the unused former logo files and mark component, and
the placeholder domain, now `no-email.invalid` (migration `20261201120000_placeholder_email_domain`
rewrites existing rows). Example database names are `nps_portal` and `nps_portal_test`, and the
deployment guide's system user, service and folders are `nps-portal`; existing installations keep their
own names in `.env`. Only the GitHub repository's name is left for the owner to change.
