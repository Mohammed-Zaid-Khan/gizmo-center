# Agent.md — GizmoCare

**Read this whole file before changing anything in this repo.** It is the source of truth for what GizmoCare is, how the code is organised and the rules every change must follow. Whoever builds a step (a person or an AI) updates the **Progress log** and **Decisions** at the end of that step.

If a request conflicts with a rule here, stop and ask. Don't quietly pick one.

---

## 1. What GizmoCare is

GizmoCare connects customers in **Bengaluru** with repair vendors for four services:

| Code | Service |
|---|---|
| `MOBILE` | Mobile phones |
| `COMPUTER` | Laptops & computers |
| `AC` | Air conditioners |
| `REFRIGERATOR` | Refrigerators |

It also runs a small **store** of accessories, tools and spare parts, with its own stock, shipped through a courier aggregator.

**Who uses it**

- **Customers:** book a home visit, track the repair, pay, buy AMC plans and store items.
- **Vendors:** solo technicians or shops with several technicians. They receive leads, which cost points.
- **GizmoCare team (ops):** uses **GizmoCare Center** to review every lead and send it to a vendor or to GizmoCare's own technicians.
- **Admin:** approves vendors and manages plans, prices and settings.

Languages: English, Hindi and Kannada (customer and vendor apps). Mobile apps will use React Native / Expo.

---

## 2. Business rules (must hold in code)

### Leads: GizmoCare Center flow (current, Dec 2026)

1. A customer books: service, problem, area/pincode, address, day, time slot.
2. The system **suggests vendors** for the lead.
3. An ops team member either:
   - **transfers** the lead to a vendor. The vendor's points are deducted **at transfer**, and the cost depends on the service (`services.lead_point_cost`). Or
   - **accepts it in-house** when GizmoCare's own skilled technicians can do the job (no points involved).
4. Every new lead has a **timer**: the time left for the team to assign it (`leads.assign_deadline_at`). Its length comes from the **lead timer setting** at the moment the lead is created. Editing a lead does **not** restart it.
4a. When the timer runs out, the lead **stays waiting and assignable**. It shows as **Overdue** (red), and the history gets one "Assign timer ran out" entry.
4b. A lead still waiting **after its booked slot has ended** becomes **EXPIRED** automatically (checked every minute): the customer's time has passed.
4c. **Booking time rules (India time):** today in a slot that hasn't ended yet, or any day up to 30 days ahead. Service and area must be switched on.
4d. **A customer is identified by phone number.** A returning caller gets the same customer record; their saved name is kept, and a different name given on the call is noted in the lead's history.
4e. Only **waiting** leads can be edited or cancelled. Cancelling needs a reason. Every change is in the lead's history.
4f. **Every staff role** (including ops agents) can add, edit, note and cancel leads. Handling leads is their main job.
5. A lead goes to **one vendor or in-house, never both** (enforced by a database check).
6. Center shows a **vendor list in the sidebar**.

### Points and plans

7. Vendors buy a **plan**, which gives points for its validity period. They can recharge when points run out.
8. **Points expire** when the plan's validity ends.
9. **No point refunds.** Vendors can **flag** a bad customer or lead for the team to review.
10. **The points balance is never an editable number.** Every change is a row in `points_ledger` (plan purchase, recharge, lead transfer, expiry, adjustment), and the balance is the sum of those rows. Fix mistakes with an `ADJUSTMENT` row, never by editing or deleting rows. The balance can never go below 0.
11. Deducting points and assigning the lead happen in **one database transaction**, with the vendor row locked (`SELECT … FOR UPDATE`) so two transfers can't spend the same points. **All point changes go through `changePoints()` in `apps/api/src/lib/points.ts`**: never insert into `points_ledger` anywhere else.
11a. A vendor has **one active plan at a time**, and must be **APPROVED** before a plan can be added. A plan's points are added the moment it is recorded.
11b. A **recharge** adds points to the active plan (so it is refused when there is no active plan). An **adjustment** (+ or −) can happen anytime. Both need a written reason.
11c. When a plan ends, a background check (every 5 minutes, `expireSubscriptions()`) marks it `EXPIRED` and removes the remaining points with an `EXPIRY` ledger row.

### Privacy

12. A vendor sees the customer's **phone number and full address only after the lead is transferred to them.** Before that, only service, problem, area, day and slot. This applies to every vendor-facing API response, notification and log line.

### The visit and the bill

13. The vendor's technician **inspects at home** and fixes it on the spot if possible. Otherwise they take the device to the **vendor's workshop** and deliver it back home.
14. There is a fixed **visit charge**, which is **adjusted into the bill** if the device is repaired.
15. Every bill states **part quality** for each part: `ORIGINAL`, `COMPATIBLE` or `REFURBISHED`. It also states the **vendor's warranty**.
16. The customer pays **in the app** (GizmoCare takes a 5–10% commission, exact rate to be decided) or **directly to the vendor**.
17. The customer picks the slot, and the vendor confirms it.

### Vendors

18. Onboarding needs **government ID, a live selfie and address proof**, then **admin approval** (`PENDING → APPROVED`). Only `APPROVED` vendors get leads.
19. Shops can add their technicians and assign jobs to them.

### AMC

20. GizmoCare sells **AMC plans** (homes and offices) and assigns the visits to vendors.

> **Open question:** the Oct 2026 plan sent each lead to up to 3 vendors (first to accept wins). The Dec 2026 Center flow has the ops team assign each lead instead. Until this is decided, build the **Center flow only**.

---

## 3. Apps and status

| App | Folder | Status |
|---|---|---|
| Express API (shared by all apps) | `apps/api` | In progress (Steps 1–2 done) |
| GizmoCare Center (ops dashboard) | `apps/center-web` | In progress: **build first** (Steps 1–2 of 6 done) |
| Customer web | `apps/customer-web` | Not started |
| Vendor web | `apps/vendor-web` | Not started |
| Admin | inside Center or `apps/admin-web` (to decide) | Not started |
| Mobile (Expo) | `apps/customer-mobile`, `apps/vendor-mobile` | Not started |
| Marketing website | separate Next.js site (designs exist) | Code exported, not in this repo |

---

## 4. Repo structure

```
Agent.md              ← this file
README.md             ← how to run it
docker-compose.yml    ← local PostgreSQL
apps/
  api/
    drizzle/          ← generated SQL migrations (commit them, never edit applied ones)
    src/
      app.ts          ← Express setup (security, routes)
      server.ts       ← starts the server
      db/             ← schema.ts, client.ts, migrate.ts, seed.ts
      lib/            ← env, errors, logger, points (ALL point changes), audit, checks, settings, params
      middleware/     ← auth, validate, errorHandler
      modules/<name>/ ← one folder per feature: <name>.routes.ts, <name>.service.ts
                        (auth, catalog = services/areas/plans, vendors, technicians, staff, settings, leads + customers, dashboard, health)
    test/             ← API tests (node:test + supertest) against a separate test database
  center-web/
    app/
      login/          ← public
      (center)/       ← everything behind login; layout.tsx = sidebar + top bar
    components/       ← Logo, NavLinks, VendorPanel, UserMenu, RefreshEvery …
      leads/          ← Countdown (live timer), lead forms, status badge, date/slot formatting
      ui/             ← Dialog, form fields, badges, Card, TableBox, button styles
    lib/api.ts        ← server-side API calls (forwards the login cookie), canEdit()
    lib/client-api.ts ← browser-side send() + useAction() for saves, date/money helpers
    proxy.ts          ← quick "has a cookie?" redirect to /login
packages/
  shared/src/index.ts ← constants, Zod schemas and types used by API AND apps
```

New apps go in `apps/`. Shared code goes in `packages/`. **Never import from one app into another.**

---

## 5. Stack and versions

| Part | Choice |
|---|---|
| Package manager | **pnpm** workspaces (`pnpm@10`) |
| Language | TypeScript, `strict` + `noUncheckedIndexedAccess` |
| API | Node 20+, **Express 5** (async errors are caught automatically) |
| Database | **PostgreSQL 16** with **Drizzle ORM** (`drizzle-orm` 0.45, `drizzle-kit` 0.31) |
| Validation | **Zod 4**: schemas live in `packages/shared` |
| Web apps | **Next.js 16** (App Router, Turbopack, `cacheComponents: true`), React 19, **Tailwind CSS 4** |
| Logging | pino (personal data and secrets redacted) |
| Mobile (later) | React Native / Expo |
| Hosting (later) | AWS or the company VPS behind HTTPS |

**Why Drizzle, not Prisma:** Prisma 8 (pre-release in Dec 2026) changed how it works. Drizzle is stable, has no engine binaries and stays close to SQL.

**Next.js 16 is newer than most AI training data.** Before writing Next.js code, read the guide in `apps/center-web/node_modules/next/dist/docs/` (for example `app/guides/authentication-with-cache-components.md`). Key differences:
- Middleware is now **`proxy.ts`**.
- With `cacheComponents`, anything that reads `cookies()`, `headers()` or request data must be **inside a `<Suspense>` boundary**, or the build fails.
- Typed `LayoutProps<"/">` and `PageProps<"/route">` helpers are global; run `next typegen` to refresh them.

---

## 6. Commands

```bash
pnpm install
docker compose up -d                 # PostgreSQL
pnpm db:migrate && pnpm db:seed      # tables + starter data
pnpm dev                             # API :4000 + Center :3000
pnpm test                            # API tests (needs the gizmocare_test database)
pnpm typecheck && pnpm lint && pnpm build
pnpm db:generate                     # after editing schema.ts → new migration in apps/api/drizzle
```

---

## 7. Architecture rules

### API (`apps/api`)

- **One folder per feature** in `src/modules/<name>/`. Routes stay thin. Business rules live in `<name>.service.ts`.
- **Validate every input** with `validate({ body, query })` and a Zod schema from `@gizmocare/shared`. Read the cleaned values from `res.locals.body` / `res.locals.query`.
- **Errors:** throw `AppError` helpers (`badRequest`, `unauthorized`, `forbidden`, `notFound`, `conflict`). Any other error becomes a generic 500 and is logged.
- **Response shape:** success is `{ <thing>: ... }` (for example `{ vendors: [...] }`). An error is `{ error: { code, message, details? } }`. Messages are plain words a staff member can act on.
- **Auth:** `requireStaff` on every staff route, then `requireRole(...)` where needed. Roles: `ADMIN`, `OPS_MANAGER`, `OPS_AGENT`.
- **Anything with money or points uses a transaction.** Write a `lead_events` row for every change to a lead.
- **Every change made in Center is written to `audit_logs`** with `audit()` (who, what, which record, the change). Never put passwords or customer contact details in it.
- Validate ids in URLs with `idParam(req)`: a malformed id is a 404, not a database error.
- Check that referenced ids exist (`assertServicesExist`, `assertAreasExist`) so callers get a clear 400.
- Prefer switching records **off** (`isActive`, vendor status) over deleting them, so history stays intact.
- Don't add queues, microservices or caches until a step needs them.

### Web apps (`apps/center-web`, future apps)

- **The browser only calls its own site.** `/api/*` is passed on to the Express API (`next.config.ts` rewrites), so the login cookie stays on the app's own domain.
- **Reading data:** in Server Components, use `apiGet()` from `lib/api.ts`. It forwards the cookie and sends people to `/login` on a 401. Put each data-reading component in its own `<Suspense>` with a skeleton fallback, so the page frame shows instantly.
- **Changing data:** a Client Component uses `useAction()` + `send()` from `lib/client-api.ts`. These show the API's error message and field errors, refresh the page data on success, and send people to `/login` if their session ended.
- **Forms:** pop-ups use `<Dialog>`; fields use the components in `components/ui/form.tsx` (they show field errors from the API by field name). Money inputs are in rupees on screen and converted to paise before sending.
- **Permissions in the UI:** hide edit buttons when `canEdit(role)` is false and admin-only parts for non-admins. The API still enforces every rule; the UI only avoids showing buttons that would fail.
- Client hooks that read the URL (`usePathname`, `useSearchParams`) must sit inside `<Suspense>` too (Cache Components rule).
- **Field errors** from the API are keyed by field path (`phone`, `customer.phone`), so a form field named `customer.phone` shows its own message. List positions are dropped (`serviceIds.0` → `serviceIds`).
- **Live timers:** use `<Countdown deadline serverNow>`. It corrects for a wrong computer clock using the server time each API list/detail returns as `now`, and renders a placeholder until it mounts (so server and browser HTML match).
- **Freshness:** until live updates (Step 6), lead screens and the dashboard re-fetch every 20–30 seconds (`router.refresh()` / `<RefreshEvery>`).
- **Dropdowns for important choices** (service, area) start empty with a "Pick …" option, so nobody saves the first item in the list by mistake.
- **No business logic in React.** The API decides; the UI shows.
- Use the shared constants and types from `@gizmocare/shared`. Don't retype them.

---

## 8. Database rules

- UUID primary keys, plus `created_at` and `updated_at` on every table. Column names are snake_case in SQL and camelCase in TypeScript (Drizzle `casing: "snake_case"`).
- **Money is integer paise** (₹1 = 100). Format it with `formatRupees()` from shared.
- Store times as `timestamptz`. Show them in **Asia/Kolkata**. "Today" means today in India time.
- Enums come from the constants in `packages/shared` (single source).
- Use database **checks** for rules that must never break (single assignee, non-negative balance, positive prices).
- **Migration workflow:** edit `schema.ts` → `pnpm db:generate` → give the file a clear name (for example `0001_vendor_flags.sql`, and update `drizzle/meta/_journal.json` to match) → `pnpm db:migrate` → commit both. **Never edit a migration that has already been applied anywhere.**
- The seed (`src/db/seed.ts`) must be safe to run twice. Mark sample data with `Sample ·`.
- Settings live in `app_settings` (one row per key) and are read with `getSettings()`, which fills in defaults from `DEFAULT_SETTINGS` in shared.
- **Tests** use a separate database (`TEST_DATABASE_URL`, default `gizmocare_test`). The helpers refuse to run unless the database name contains "test", and wipe it at the start of each test file.

---

## 9. Security and privacy

- Staff sessions use a random token in an **httpOnly, SameSite=Lax cookie** (`gc_staff_session`, Secure in production). The database stores only its **SHA-256 hash**. Logout deletes the row.
- Passwords are hashed with **bcrypt** (cost 12). A login with an unknown email runs a dummy compare, so it takes the same time as a wrong password.
- **Login rate limit:** 10 per 15 minutes per IP.
- **CSRF guard:** POST/PUT/PATCH/DELETE must be `application/json`.
- CORS allows only the web app's origin. `helmet` is on. Body limit is 100 KB.
- **Never log** passwords, tokens, cookies, customer phone numbers or addresses.
- **Never** send a customer's phone or address to a vendor before transfer (rule 12).
- Secrets live only in `.env` files, which are git-ignored. Commit `.env.example` with safe placeholder values.
- When redirecting after login, only allow paths on the same site (`/...`, never `//` or full URLs).

---

## 10. Design (white + orange)

Same look as the marketing website.

| Token (Tailwind) | Value | Use |
|---|---|---|
| `ink` | `#111111` | main text, dark buttons |
| `body` | `#3A3A3A` | paragraphs |
| `muted` | `#5A5A5A` | labels, secondary text |
| `faint` | `#6B6B70` | small hints |
| `card` | `#F5F5F5` | card backgrounds |
| `line` | `#E8E8E8` | 1px borders |
| `canvas` | `#FAFAFA` | app background |
| `brand` | `#FE4F02` | orange accents, icons |
| `brand-light` | `#FF7A3D` | top of the orange gradient |
| `brand-text` | `#C53D00` | orange **text** on white (passes contrast) |
| `tint` / `tint-line` | `#FFF3EC` / `#FFD2BA` | soft orange highlight |
| `ok` / `warn` / `bad` (+ `-bg`) | green / amber / red | status |

- Font: **Inter Tight** (`next/font/google`), weights 300–600.
- Big page titles use `.heading-grad` (weight 300, dark-to-warm-grey fade).
- Main action: `.btn-brand` (orange gradient, **dark text**; white on this orange fails contrast). Secondary action: `bg-ink text-white`.
- Corners: cards 20–28px, buttons and fields 12–14px. Light grey cards with a 1px `line` border.
- Grey pill tabs and filters use `.pill-track`.
- Use only theme tokens: no raw hex values in components.
- Accessibility: real `<button>`, `<a>` and `<label>` elements; `aria-label` on icon-only buttons; visible focus ring (orange); click targets ≥ 40px; text contrast ≥ 4.5:1.
- Show real numbers or a clear empty state. **Never fake data** in the UI.

---

## 11. Code style

- Small files with clear names. A comment explains **why**, not what.
- Write user-facing text in plain, friendly English. Errors say what to do next.
- No `any`. No ts-ignore without a comment saying why.
- Keep dependencies few; ask before adding a big one.
- Commit messages: `area: what changed` (for example `center: lead inbox with timer`).

---

## 12. Definition of done (every step)

A step is finished only when all of these pass:

1. `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm build` pass. New API behaviour gets a test in `apps/api/test/`.
2. Migrations apply on a fresh database, and the seed runs twice without errors.
3. Every new API route was tested: success, bad input, not logged in, wrong role.
4. Money and points changes were tested for the edge cases (not enough points, two transfers at once).
5. New screens were checked in a browser at desktop (1440px) and phone (390px) widths, with no console errors.
6. README and **this file** are updated (Progress log, Decisions, any new rules).

---

## 13. Build plan: GizmoCare Center

| Step | What | Status |
|---|---|---|
| 1 | **Foundation:** monorepo, database schema, staff login, dashboard frame, sidebar vendor list, dashboard counters | ✅ Done (18 Dec 2026) |
| 2 | **Basic records:** CRUD pages for services and point costs, areas, vendors (with services, areas, technicians, status), in-house technicians, plans, vendor points (recharge/adjust with reason), team members and roles, lead-timer setting | ✅ Done (18 Dec 2026) |
| 3 | **Lead inbox:** lead list with live countdown, filters, lead detail with history, add a lead from a phone call, overdue + expiry handling | ✅ Done (18 Dec 2026) |
| 4 | **Assigning:** vendor suggestions (service + area + approved + enough points + ranking), transfer (transaction + points deduction + event), accept in-house (pick a technician), contact unlocks after transfer | Next |
| 5 | **Job tracking:** visit → fixed on spot / workshop → delivered; bill with parts, part quality, warranty and visit-charge adjustment; payment (in app / direct) | |
| 6 | **Finishing:** live updates, timer alerts, flags review, reports, audit view | |

After Center: vendor web → customer web → admin pieces → mobile apps (order to be confirmed).

---

## 14. Placeholders still to decide

- Real **lead point cost** per service, **visit charge**, and **plan** prices, points and validity (the seed uses sample values).
- **Commission rate** (5–10%).
- **Lead timer length** (how many minutes ops has to assign).
- Vendor suggestion **ranking** (distance? rating? points? fairness rotation?).
- Whether the "up to 3 vendors, first to accept" broadcast still exists alongside the Center flow.
- Where admin screens live (inside Center by role, or a separate app). *For now, admin features (team, lead rules) are inside Center, shown only to the Admin role.*
- **Vendor verification documents** (ID, selfie, address proof): there is no upload yet. Staff check them outside the app and then press Approve. Decide where documents are stored (for example S3) before the vendor app.
- **Plan payments** are recorded by staff by hand (with a payment note). An online payment gateway (for example Razorpay) comes with the vendor app.
- **Phone numbers:** any 10-digit number is accepted (saved as +91…). Tighten this to real Indian mobile numbers (starting 6–9) before launch if wanted.
- **Do recharged points expire with the plan?** Built as yes (they belong to the active plan). Confirm.
- **What should happen when a lead's assign timer runs out?** Built as: it stays assignable, shows Overdue, and the history notes it. The original plan said "expire". Should overdue leads also alert a manager (Step 6), or be expired after a grace period?
- Website/app bookings (`source` WEB/APP) will come from the customer apps; for now every lead is typed in by the team.
- If a returning customer gives a different name, we keep the saved name. Should staff be able to edit customer details (name, email) in Center?

---

## 15. Decisions

| Date | Decision | Why |
|---|---|---|
| 18 Dec 2026 | Monorepo with pnpm workspaces: `apps/*` + `packages/shared` | One API and shared types for all future apps |
| 18 Dec 2026 | Drizzle ORM instead of Prisma | Prisma 8 pre-release changed its workflow; Drizzle is stable and simple |
| 18 Dec 2026 | Sessions in the database + httpOnly cookie (not JWT) | Logout and blocking a staff member take effect immediately |
| 18 Dec 2026 | Web app calls `/api/*` on its own domain, rewritten to Express | Keeps the cookie first-party and avoids CORS cookie problems |
| 18 Dec 2026 | Kept Next.js `cacheComponents` on, and stream user-specific parts in `<Suspense>` | It becomes the default in the next major Next.js version |
| 18 Dec 2026 | Points balance = sum of `points_ledger`, never a stored number | Every point can be traced; disputes are easy to check |
| 18 Dec 2026 | Lead history in `lead_events` | Needed for disputes and accountability |
| 18 Dec 2026 | One active plan per vendor; recharges top up the active plan; leftover points expire when it ends | Simple, matches "points expire with plan validity" |
| 18 Dec 2026 | Only approved vendors can get a plan | Avoids taking money from vendors who may be rejected |
| 18 Dec 2026 | `audit_logs` table for every change made in Center | Ops teams need to see who changed a vendor, plan or setting |
| 18 Dec 2026 | Records are switched off, never deleted, from Center | Keeps history and links (leads, ledger) intact |
| 18 Dec 2026 | There must always be one active admin; admins can't demote or switch off themselves; switching someone off or changing their role logs them out | Prevents lock-outs and stale permissions |
| 18 Dec 2026 | API tests with node:test + supertest on a real Postgres test database | Catches real database behaviour (locks, constraints) that mocks would miss |
| 18 Dec 2026 | Timer running out marks a lead Overdue instead of expiring it; leads expire only when their booked slot ends | Expiring at the timer would silently drop paying customers whose slot is still ahead |
| 18 Dec 2026 | Customers are matched by phone number | Phone is what the team has on a call; avoids duplicate customers |
| 18 Dec 2026 | Screens poll every 20–30 s for now | Simple and good enough until live updates in Step 6 |
| 18 Dec 2026 | Demo account buttons on the login page in development only; demo users are seeded only with `SEED_DEMO_USERS=true` and never in production | Quick local testing without exposing logins on a live site |

---

## 16. Progress log

### Step 1 — Foundation (18 Dec 2026)

- **Built:** repo setup; 16 tables (staff, sessions, services, areas, vendors + their services/areas/technicians, in-house technicians + services, plans, subscriptions, points ledger, customers, leads, lead events); seed with sample data; Express API (`/health`, staff login/logout/me, `/vendors`, `/dashboard/summary`); Center login page, protected frame with sidebar menu and searchable vendor list, top bar with user and logout, dashboard counters, placeholder pages.
- **Tested:** every API route (including wrong password, bad input, CSRF guard, rate limit, logout, fake cookie); browser flow of login → redirect back → search/filter → menu → logout; desktop and phone screenshots; typecheck, lint and build pass.
- **Known gaps:** no tests in code yet (add a test setup in Step 2); the favicon is the Next.js default; the mobile layout hides the vendor list.

### Step 2 — Basic records (18 Dec 2026)

- **Built:**
  - Database: `app_settings` (lead timer, low-points warning) and `audit_logs` (migration `0001_settings_audit`).
  - API: services (edit point cost, visit charge, on/off), areas (add/edit), plans (add/edit), vendors (add, edit, services, areas, status with reason, technicians), vendor plans and points (add plan, recharge, adjust, with a locked transaction), in-house technicians, team members (admin only: add, edit role, switch off, reset password), settings, and the plan-expiry check.
  - Center: Vendors list (filters, search, add), vendor page (details, status actions, services/areas, technicians, points balance and history, plan history), Technicians page, Plans & points page (plans plus point cost and visit charge per service), Settings page (lead rules, areas, team). The sidebar vendor list links to each vendor and uses the low-points setting. Agents see everything read-only.
- **Tested:** 22 API tests (access, validation, duplicates, status rules, plan rules, recharge/adjust, five parallel spends where only the affordable ones succeed, plan expiry, catalog, team rules, settings). Browser click-through of every form as admin, plus read-only checks as an agent. Fresh database migrate + seed twice. Desktop and phone screenshots. Typecheck, lint and build pass.
- **Known gaps:** no document upload for vendor verification; plan payments recorded by hand; no audit-log viewer yet (Step 6); the mobile layout still hides the sidebar vendor list.
- **Added after Step 2:** one-click demo logins (development only); fixed the migrations folder path on Windows. `pnpm test` still needs a Unix-style shell.

### Step 3 — Lead inbox (18 Dec 2026)

- **Built:**
  - API: `POST /leads` (phone bookings: matches a returning customer by phone, starts the timer from settings, checks the booking day/slot in India time and that the service and area are on), `GET /leads` (Waiting / Assigned / Closed / All views with counts, service and area filters, name/phone search, pages of 50, server time for timers), `GET /leads/:id` (details + full history with who did what), `PATCH /leads/:id` (fix details while waiting, records each change), `POST /leads/:id/cancel` (reason required), `POST /leads/:id/notes`, `GET /customers/lookup?phone=`. A background check every minute notes timers that ran out and expires leads whose booked slot has ended.
  - Center: Leads page (tabs with counts, filters, search, live countdowns, overdue in red, auto-refresh, paging), New lead form (returning-customer lookup by phone, slots that are over today disabled, service and area must be picked), lead page (big countdown, job, customer with tap-to-call, history timeline, add note, edit, cancel, placeholder for Step 4 assigning), dashboard "Most urgent" list.
  - Validation errors now use field paths (`customer.phone`) so nested form fields show their own message.
- **Tested:** 16 new API tests (38 total): booking-time rules at fixed clock times (including near midnight India time), creating leads, returning customers, bad input, switched-off areas, list views/filters/search, edit/cancel rules, notes, timer-ended (once) and slot-ended expiry. Browser click-through of every lead action, desktop and phone screenshots, fresh database migrate + seed twice; typecheck, lint and build pass.
- **Found and fixed during testing:** the Area dropdown defaulted to the first area (a lead got the wrong area), so service and area now start empty; on phones the timer showed below the details, so it now comes first.
- **Fixed after review:** phone numbers and search terms no longer reach the logs (query strings, Referer and failed-query values are stripped); the New lead form now replaces an auto-filled name when the phone number is corrected.
- **Fixed (from Step 2):** points history could list simultaneous changes in the wrong order; ledger rows are now timestamped when saved, under the vendor lock.
- **Known gaps:** customer details can't be edited in Center yet; no alerts when a timer runs out (Step 6); the sidebar has no waiting-leads count yet.

