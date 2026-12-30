# Agent.md — GizmoCare

> **Folder layout (21 Dec 2026):** this folder holds the Center: `api/`, `web/` and `shared/`. The public website is in `../website`.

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
5a. **Suggested vendors** = APPROVED vendors who do the lead's service. Each shows what blocks a transfer (no active plan, not enough points) and a one-line reason for its position. Default order (until §14 ranking is decided, see `rankVendors()`): can transfer + covers the area → can transfer but outside their area → can transfer but already had this lead (reassigned; never "Best match") → blocked; then fewest leads in the last 7 days, then longest since their last lead, then most points.
5b. **Transfer rules:** the vendor must be APPROVED, do the service, have an **active plan** and **enough points** for the service's lead cost. If they don't cover the lead's area, the transfer needs a written note confirming they'll go. Points are taken at transfer, inside the same transaction that assigns the lead (lead row locked **first**, then the vendor row). **No refunds.**
5c. **In-house rules:** the technician must be active and set up for the service. No points are used.
5d. Only one assignment can win: if two people assign the same lead at once, the second gets "already transferred by …".
5e. Until the vendor app exists, ops **calls the vendor** to hand over the job; the lead page shows the vendor's number after transfer.
6. Center shows a **vendor list in the sidebar**.

### Points and plans

7. Vendors buy a **plan**, which gives points for its validity period. They can recharge when points run out.
8. **Points expire** when the plan's validity ends.
9. **No point refunds.** Vendors can **flag** a bad customer or lead for the team to review. This includes **reassigned leads**: if the team takes a lead back from a vendor, that vendor keeps the charge (owner's decision, 19 Dec 2026).
10. **The points balance is never an editable number.** Every change is a row in `points_ledger` (plan purchase, recharge, lead transfer, expiry, adjustment), and the balance is the sum of those rows. Fix mistakes with an `ADJUSTMENT` row, never by editing or deleting rows. The balance can never go below 0.
11. Deducting points and assigning the lead happen in **one database transaction**, with the vendor row locked (`SELECT … FOR UPDATE`) so two transfers can't spend the same points. **All point changes go through `changePoints()` in `api/src/lib/points.ts`**: never insert into `points_ledger` anywhere else.
11a. A vendor has **one active plan at a time**, and must be **APPROVED** before a plan can be added. A plan's points are added the moment it is recorded.
11b. A **recharge** adds points to the active plan (so it is refused when there is no active plan). An **adjustment** (+ or −) can happen anytime. Both need a written reason.
11c. When a plan ends, a background check (every 5 minutes, `expireSubscriptions()`) marks it `EXPIRED` and removes the remaining points with an `EXPIRY` ledger row.

### Privacy

12. A vendor sees the customer's **name, phone number and full address only after the lead is transferred to them.** Before that, only service, problem, area, day and slot. This applies to every vendor-facing API response, notification and log line. **Build every vendor-facing lead with `toVendorLeadView()`** (`api/src/modules/leads/assign.service.ts`); it is covered by tests.

### The visit and the bill

13. The vendor's technician **inspects at home** and fixes it on the spot if possible. Otherwise they take the device to the **vendor's workshop** and deliver it back home.
13a. **Job stages** (`leads.job_status`, set when a lead is assigned): `SCHEDULED` (visit pending) → `REPAIRED` (fixed on the spot) | `IN_WORKSHOP` | `NOT_REPAIRED`; `IN_WORKSHOP` → `REPAIRED` (delivered back) | `NOT_REPAIRED`; then bill → payment → `COMPLETED`. Allowed moves live in `JOB_MOVES` (shared). "Not repaired" needs a reason. Until the vendor app exists, **ops records each stage** after checking with the vendor or technician.
14. There is a fixed **visit charge**, which is **adjusted into the bill** if the device is repaired. *Built as (`billTotals()` in shared):* repaired → the customer pays parts + labour, never less than the visit charge (the visit charge isn't added on top); not repaired → the customer pays the visit charge only. The visit charge is copied onto the bill when it is first made.
15. Every bill states **part quality** for each part: `ORIGINAL`, `COMPATIBLE` or `REFURBISHED`. It also states the **vendor's warranty** (in days; 0 = no warranty, but it must be stated). Both are enforced by database checks. A bill can only be made after the visit outcome; a "not repaired" bill has no parts or labour. One bill per lead; it can be edited until paid, then it's **locked**.
16. The customer pays **in the app** (GizmoCare takes a commission) or **directly to the vendor** (no commission). In-house jobs are paid in the app or directly to GizmoCare (no commission: GizmoCare keeps it all). The commission % is a setting (`commissionPercent`, admin-only; sample default 10%) and is **copied onto the bill when payment is recorded**, so later changes don't alter past bills. Recording payment completes the job. No payment gateway yet: staff record payments.
16a. **Reassigning:** the team can take a lead back from a vendor or in-house technician **before the visit** (stage `SCHEDULED`), with a reason. The lead goes back to Waiting with a **fresh assign timer**; if its booked slot has passed, a new day and slot are required. The first vendor **keeps the charge** (rule 9); the next vendor pays their own points. Suggestions mark vendors who **had this lead** before.
16b. **Bill numbers:** each bill gets a number when payment is recorded, in order per Indian financial year (April–March, India time): `GC/2026-27/000001`. One counter row per year in `invoice_counters`, incremented inside the payment transaction, so numbers never repeat or skip. Bills paid before Step 6 have no number.
16c. **GST:** not calculated yet (no GST lines). Vendors can have an optional **GSTIN** (checked format, saved in capitals). Get an accountant's advice before adding tax lines.
16d. **Vendor payouts:** for in-app payments GizmoCare owes the vendor *bill total − commission*. Owed = everything earned − everything paid out. Only **admins** record payouts (amount + bank/UPI reference), never more than owed (vendor row locked while checking). Direct-to-vendor payments don't count: the vendor already has that money.
17. The customer picks the slot, and the vendor confirms it.

### Vendors

18. Onboarding needs **government ID, a live selfie and address proof**, then **admin approval** (`PENDING → APPROVED`). Only `APPROVED` vendors get leads.
19. Shops can add their technicians and assign jobs to them.
19a. **Customer flags:** when a vendor reports a problem customer, the team logs a flag on the lead (records which vendor). One open flag per lead. An **ops manager or admin** reviews it with a note: **Upheld** (warns the team on every later booking by that customer: on the lead page and in the new-lead form) or **Dismissed** (kept in history, warns no one). Flags never block a booking.

### AMC

20. GizmoCare sells **AMC plans** (homes and offices) and assigns the visits to vendors.

> **Open question:** the Oct 2026 plan sent each lead to up to 3 vendors (first to accept wins). The Dec 2026 Center flow has the ops team assign each lead instead. Until this is decided, build the **Center flow only**.

---

## 3. Apps and status

| App | Folder | Status |
|---|---|---|
| Express API (shared by all apps) | `api` | Center's API complete (Steps 1–6) |
| GizmoCare Center (ops dashboard) | `web` | ✅ **Complete** (all 6 steps, 21 Dec 2026) |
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
                        (auth, catalog = services/areas/plans, vendors, technicians, staff, settings,
                         leads + customers (leads.service, assign.service, jobs.service), dashboard, health)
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
| Validation | **Zod 4**: schemas live in `shared` |
| Web apps | **Next.js 16** (App Router, Turbopack, `cacheComponents: true`), React 19, **Tailwind CSS 4** |
| Logging | pino (personal data and secrets redacted) |
| Mobile (later) | React Native / Expo |
| Hosting (later) | AWS or the company VPS behind HTTPS |

**Why Drizzle, not Prisma:** Prisma 8 (pre-release in Dec 2026) changed how it works. Drizzle is stable, has no engine binaries and stays close to SQL.

**Next.js 16 is newer than most AI training data.** Before writing Next.js code, read the guide in `web/node_modules/next/dist/docs/` (for example `app/guides/authentication-with-cache-components.md`). Key differences:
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
pnpm db:generate                     # after editing schema.ts → new migration in api/drizzle
```

---

## 7. Architecture rules

### API (`api`)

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

### Web apps (`web`, future apps)

- **The browser only calls its own site.** `/api/*` is passed on to the Express API (`next.config.ts` rewrites), so the login cookie stays on the app's own domain.
- **Reading data:** in Server Components, use `apiGet()` from `lib/api.ts`. It forwards the cookie and sends people to `/login` on a 401. Put each data-reading component in its own `<Suspense>` with a skeleton fallback, so the page frame shows instantly.
- **Changing data:** a Client Component uses `useAction()` + `send()` from `lib/client-api.ts`. These show the API's error message and field errors, refresh the page data on success, and send people to `/login` if their session ended.
- **Forms:** pop-ups use `<Dialog>`; fields use the components in `components/ui/form.tsx` (they show field errors from the API by field name). Money inputs are in rupees on screen and converted to paise before sending.
- **Permissions in the UI:** hide edit buttons when `canEdit(role)` is false and admin-only parts for non-admins. The API still enforces every rule; the UI only avoids showing buttons that would fail.
- Client hooks that read the URL (`usePathname`, `useSearchParams`) must sit inside `<Suspense>` too (Cache Components rule).
- **Field errors** from the API are keyed by field path (`phone`, `customer.phone`), so a form field named `customer.phone` shows its own message. List positions are dropped (`serviceIds.0` → `serviceIds`).
- **Live timers:** use `<Countdown deadline serverNow>`. It corrects for a wrong computer clock using the server time each API list/detail returns as `now`, and renders a placeholder until it mounts (so server and browser HTML match).
- **Live updates:** a database trigger sends `pg_notify('gizmocare_live')` on every new `lead_events` row (plus `notifyLive()` from code for flags, vendors and payouts). The API keeps one LISTEN connection and streams to screens at `GET /live` (server-sent events, login required, 25 s keep-alive). Messages carry only ids and types, never customer details. In Center, `<LiveProvider>` (in the `(center)` layout) refreshes the page data (`router.refresh()`, grouped within 0.6 s), updates sidebar counts from `GET /live/counts` (waiting, overdue, open flags), shows pop-ups for new leads and timers running out, and refreshes every 60 s as a backup. Don't add per-screen polling. The database connection that listens must be direct, not pooled: `listenUrl()` turns a Neon `-pooler` address into the direct one, and `LIVE_DATABASE_URL` overrides it.
- **Dropdowns for important choices** (service, area) start empty with a "Pick …" option, so nobody saves the first item in the list by mistake.
- **No business logic in React.** The API decides; the UI shows.
- Use the shared constants and types from `@gizmocare/shared`. Don't retype them.

---

## 8. Database rules

- UUID primary keys, plus `created_at` and `updated_at` on every table. Column names are snake_case in SQL and camelCase in TypeScript (Drizzle `casing: "snake_case"`).
- **Money is integer paise** (₹1 = 100). Format it with `formatRupees()` from shared.
- Store times as `timestamptz`. Show them in **Asia/Kolkata**. "Today" means today in India time.
- Enums come from the constants in `shared` (single source).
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

1. `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm build` pass. New API behaviour gets a test in `api/test/`.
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
| 4 | **Assigning:** vendor suggestions (service + area + approved + enough points + ranking), transfer (transaction + points deduction + event), accept in-house (pick a technician), contact unlocks after transfer | ✅ Done (19 Dec 2026) |
| 5 | **Job tracking:** visit → fixed on spot / workshop → delivered; bill with parts, part quality, warranty and visit-charge adjustment; payment (in app / direct); reassign before the visit | ✅ Done (19 Dec 2026) |
| 6 | **Finishing:** live updates and pop-ups, sidebar counts, customer flags and review, vendor payouts, bill numbers, vendor GSTIN, reports, activity log | ✅ Done (21 Dec 2026) |

After Center: vendor web → customer web → admin pieces → mobile apps (order to be confirmed).

---

## 14. Placeholders still to decide

- Real **lead point cost** per service, **visit charge**, and **plan** prices, points and validity (the seed uses sample values).
- **Commission rate** (5–10%). *Built as a setting, sample default 10%.*
- **Lead timer length** (how many minutes ops has to assign).
- Vendor suggestion **ranking** (distance? rating? points? fairness rotation?). *Built for now: fairness rotation (fewest leads this week first), see rule 5a. Change it in `rankVendors()`.*
- Whether the "up to 3 vendors, first to accept" broadcast still exists alongside the Center flow.
- Where admin screens live (inside Center by role, or a separate app). *For now, admin features (team, lead rules) are inside Center, shown only to the Admin role.*
- **Vendor verification documents** (ID, selfie, address proof): there is no upload yet. Staff check them outside the app and then press Approve. Decide where documents are stored (for example S3) before the vendor app.
- **Plan payments** are recorded by staff by hand (with a payment note). An online payment gateway (for example Razorpay) comes with the vendor app.
- **Phone numbers:** any 10-digit number is accepted (saved as +91…). Tighten this to real Indian mobile numbers (starting 6–9) before launch if wanted.
- **Do recharged points expire with the plan?** Built as yes (they belong to the active plan). Confirm.
- **What should happen when a lead's assign timer runs out?** Built as: it stays assignable, shows Overdue, the history notes it, and every open Center screen shows a pop-up and a red count in the sidebar. Should it also SMS/WhatsApp a manager?
- Website/app bookings (`source` WEB/APP) will come from the customer apps; for now every lead is typed in by the team.
- If a returning customer gives a different name, we keep the saved name. Should staff be able to edit customer details (name, email) in Center?
- ~~What if a vendor can't do a job after transfer?~~ **Decided 19 Dec 2026:** the team can reassign; the first vendor doesn't get points back (rules 9, 16a).
- ~~Visit charge meaning~~ **Decided 21 Dec 2026:** keep "parts + labour, never below the visit charge".
- **GST lines on bills:** bill numbers and vendor GSTINs are built; tax lines are not. Who is the seller on the bill (GizmoCare or the vendor), and which GST rates apply? Ask an accountant.
- ~~Reassigning after the visit~~ **Decided 21 Dec 2026:** stays blocked; use "Couldn't be repaired".
- **Payment gateway** (e.g. Razorpay) for in-app payments and vendor payouts: everything is recorded by staff for now.
- **Bill copies:** should the customer get the bill by SMS/WhatsApp/PDF? (Comes with the customer app or a notification step.)
- **Vendor payouts** are built (rule 16d). How often are vendors paid (weekly?), and should Center remind admins?
- Should transferring to a vendor **outside their area** be allowed at all, or only for some roles? Built as: anyone, with a required note.
- Distance-based suggestions need vendor and customer locations (maps). Not built.

---

## 15. Decisions

| Date | Decision | Why |
|---|---|---|
| 18 Dec 2026 | Monorepo with pnpm workspaces: `apps/*` + `shared` | One API and shared types for all future apps |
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
| 18 Dec 2026 | Screens poll every 20–30 s for now (replaced by live updates on 21 Dec) | Simple and good enough until live updates in Step 6 |
| 19 Dec 2026 | Default vendor ranking = fairness rotation (fewest leads in 7 days), blocked vendors shown with the reason | Ranking is still undecided; rotation is fair, easy to explain, and ops can still pick anyone eligible |
| 19 Dec 2026 | Transfers need an active plan as well as enough points | Points belong to a plan; matches "points expire with plan validity" |
| 19 Dec 2026 | Outside-area transfers allowed with a required note | Ops sometimes knows a vendor will travel; the note keeps it accountable |
| 19 Dec 2026 | Lock order for assigning: lead row first, then vendor row | Same order everywhere prevents deadlocks when two people act at once |
| 19 Dec 2026 | `toVendorLeadView()` is the single way to show a lead to a vendor | Rule 12 lives in one tested place before the vendor app exists |
| 18 Dec 2026 | Demo account buttons on the login page in development only; demo users are seeded only with `SEED_DEMO_USERS=true` and never in production | Quick local testing without exposing logins on a live site |
| 19 Dec 2026 | Reassign allowed before the visit; first vendor keeps the charge; fresh timer | Owner's decision; keeps points simple and non-refundable |
| 19 Dec 2026 | Job stage stored on the lead (`job_status`) with every change in `lead_events` | One place to see where a job is; full history for disputes |
| 19 Dec 2026 | Bill total = parts + labour, minimum the visit charge; not repaired = visit charge | Plain reading of "visit charge adjusted into the bill" (to be confirmed) |
| 19 Dec 2026 | Commission % and visit charge are copied onto the bill | Changing settings or prices later never changes past bills |
| 19 Dec 2026 | Part quality and stated warranty enforced by database checks, not just forms | Rule 15 can't be skipped by any future screen or app |
| 21 Dec 2026 | Kept the visit-charge rule as built | Simple to explain to customers; the visit charge is a minimum, never an extra |
| 21 Dec 2026 | Bill numbers + optional vendor GSTIN now; no GST calculation | Numbers and GSTINs are needed whatever the tax setup; tax lines depend on who the seller is, so an accountant decides |
| 21 Dec 2026 | Reassigning stays blocked once the device is in the workshop | The vendor has the customer's device; "Couldn't be repaired" closes it cleanly with a record |
| 21 Dec 2026 | Track vendor payouts (owed vs paid out), admin-only | GizmoCare holds vendors' money after in-app payments; it must be visible and accountable |
| 21 Dec 2026 | Live updates with Postgres LISTEN/NOTIFY + server-sent events (replaced 20–30 s polling) | No extra service (no Redis/websocket server); one-way updates are all Center needs; works through the Next.js `/api` rewrite |
| 21 Dec 2026 | Customer flags need a manager's review before they warn anyone | One angry report shouldn't label a customer; the note keeps it fair |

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

### Step 4 — Assigning leads (19 Dec 2026)

- **Built:**
  - API: `GET /leads/:id/suggestions` (approved vendors who do the service, with balance, active plan, area cover, active technicians, leads in 7 days, last lead, blockers and a reason, ranked by `rankVendors()`; plus in-house technicians who do the service with their jobs that day), `POST /leads/:id/transfer` (all rules in 5b, points via `changePoints()`, history entry with points and balance, audit), `POST /leads/:id/in-house`. Lead details now include who assigned it, the vendor or technician (with phone), and the points charged. Vendor ledger rows carry `leadId`. `toVendorLeadView()` for vendor-facing data.
  - Center: "Assign this lead" panel at the top of a waiting lead (Vendors and In-house tabs, Best match tag, Outside area badge, blocked vendors greyed with the reason), transfer confirmation showing points and the balance before → after (outside area needs a note), in-house confirmation, green "Transferred" / "In-house" card with tap-to-call, history entries for both, and links from a vendor's points history to the lead.
- **Tested:** 14 new API tests (52 total): suggestions and ranking, blockers, not enough points (nothing changes), no plan / not approved / wrong service, outside area with and without a note, exact points taken + ledger link, assigning twice, two people assigning at the same moment (one wins, charged once), cancelled lead, suspended vendor, in-house rules, and the vendor privacy view. Browser click-through of transfer, outside-area transfer and in-house; desktop and phone screenshots; fresh database migrate + seed twice; typecheck, lint and build pass.
- **Fixed after review:** a plan past its end date can no longer pay for a transfer or take a recharge while waiting for the expiry job.
- **Known gaps:** no reassign/undo after transfer (see §14); vendors aren't notified automatically (no vendor app yet); no distance-based ranking.

### Step 5 — Job tracking, bills, payment, reassign (19 Dec 2026)

- **Fixed after review:** a vendor whose lead was reassigned could return as Best match for it; they now rank after other vendors who can take it.

- **Built:**
  - Database (migration `0002_jobs_bills`): `leads.job_status` (existing assigned leads were set to "visit pending"), `bills` and `bill_items` with checks for part quality, stated warranty on repairs and paid-has-method; `commissionPercent` setting.
  - API: `POST /leads/:id/job` (visit outcome / delivery, only allowed moves), `PUT /leads/:id/bill` (create or replace until paid; totals via `billTotals()`), `POST /leads/:id/payment` (method rules for vendor vs in-house jobs, commission copied from settings for in-app vendor payments, completes the job and locks the bill), `POST /leads/:id/reassign` (rule 16a). Lead details now include the bill; inbox tabs are Waiting / In progress / Completed / Closed / All; suggestions flag vendors who had the lead; the "timer ran out" note can happen again after a reassign.
  - Center: "The job" panel on assigned leads (progress steps, stage buttons with notes, bill editor with live total and per-line checks, bill view with part quality, warranty, payment and commission, payment dialog with commission preview, reassign dialog with the "points aren't returned" warning and new day/slot when the slot has passed), new inbox tabs with job stage badges, "Had this lead" badge, commission setting.
- **Tested:** 17 new API tests (69 total): allowed and blocked stage moves, bill before outcome, part quality and warranty rules, totals (including the visit-charge minimum and not-repaired), payment rules, commission (default and changed setting), locked after paid, in-house payments, reassign (no refund, next vendor charged, fresh timer, slot passed needs a new day, blocked after the visit, in-house), timer re-arming, and the new tabs. Browser click-through of a full job (workshop → delivered → bill → in-app payment), a reassignment and an unrepaired in-house job; desktop and phone screenshots; fresh database migrate + seed twice; typecheck, lint and build pass.
- **Found and fixed during testing:** two cards were both called "The job" (details card renamed "Booking details"); a bill line's warning stayed after it was fixed; five progress steps were tight on phones (only the current step's name shows there now).
- **Known gaps:** no GST/invoice numbers; no vendor payout tracking; no bill copy to the customer; stages are recorded by ops, not the vendor.

### Step 6 — Finishing: live updates, flags, payouts, reports (21 Dec 2026)

- **Built:**
  - Database (migration `0003_flags_payouts_live`): `customer_flags` (one open flag per lead), `vendor_payouts`, `invoice_counters`, `bills.invoice_number`, `vendors.gstin`, and the `lead_events_notify` trigger.
  - API: `GET /live` (server-sent events) and `/live/counts`; `POST /leads/:id/flags`, `GET /flags`, `POST /flags/:id/review`; `GET /vendors/:id/money`, `POST /vendors/:id/payouts` (admin); bill numbers at payment; `GET /reports/summary` (editors; default last 30 days, max 366); `GET /activity` (admin, 50 per page). Customer lookup and lead details include flags.
  - Center: screens update by themselves ("Live" dot), pop-ups for new and overdue leads, sidebar counts; Flags page and review dialog; "Flag customer" and flag warnings on the lead page and in the new-lead form; vendor money card with payouts; GSTIN in the vendor form; bill number on bills; Reports (number tiles, daily chart with hover details, by service, by vendor with money owed); Activity log with filters.
- **Tested:** 14 new API tests (83 total): the trigger's message (no customer details), the live stream end to end, counts, flags (one open per lead, review rules, warning on the next booking), bill numbers (order, financial-year edge at midnight 31 March India time), payouts (owed sum, admin only, no overpaying, two at once can't overpay), reports (numbers, ranges, access), activity (admin only), GSTIN format. Live messages checked through the Next.js `/api` rewrite (arrive at once). Browser click-through on desktop and phone: flag → review → warning, payout card, reports with hover, bad date range message, activity, a pop-up and list update when a lead is created elsewhere, agents can't see Reports. Fresh database migrate + seed twice; typecheck, lint and build pass.
- **Found and fixed during testing:** Reports tables made the page too wide on phones and cut off "Owed now" on desktop (tables now full width, cards can shrink); chart labels were tiny on phones (chart scrolls sideways and starts at today).
- **Known gaps:** no GST lines; no payment gateway; no SMS/WhatsApp alerts; vendor stages and flags are still logged by ops until the vendor app exists.
- **Merged into this repo (21 Dec 2026):** the step 6 package was built on an older copy, so only its step 6 changes were merged; the website connection, demo logins, log redaction and earlier fixes were kept. Added on merge: live updates listen on a direct database connection and retry if they can't connect; website partner applications refresh open screens. 94 API tests pass. The new screens were not re-checked by eye in a browser after the merge.

### Accounts and sign-out (21 Dec 2026)

- **Rules:** anyone can ask for an account at `/signup`, but it is switched off (`staff_users.pending_approval`) until an **admin** approves it and picks the role (Settings → Team). Never let a sign-up log in without approval: Center shows customer phone numbers and addresses. The sign-up and forgot-password forms answer the same whether or not the email exists.
- **Forgot password:** `password_resets` stores only the token's hash; links last 30 minutes, work once, and a reset logs out every device. Mail goes through `lib/mail.ts` (`SMTP_URL`, `MAIL_FROM`); without it, local development prints the mail in the API terminal and production logs an error.
- **Also:** sign-out asks for confirmation; mandatory fields show `*` (from the `required` prop); logged-out pages share `AuthShell` with a moving orange card. Migration `0004_signup_password_reset`; new dependency `nodemailer`.
- **Tested:** 101 API tests pass; build passes; login, sign-up and forgot-password layouts screenshotted. Sign-out dialog, form messages and team approval not yet clicked through in a browser. No real email sent yet.

### Center frame (21 Dec 2026)

- The sidebar collapses to icons and the vendor list folds away; both choices are remembered per browser (`lib/use-stored.ts`).
- The top-bar bell lists the latest new, overdue and flagged leads, plus account requests for admins (`GET /live/notifications`, no customer details). "Unread" is tracked per browser, not per staff account.
- The logged-out orange card shows the four services and job stages in the same layout on tall and short screens, and stops moving when the device asks for reduced motion.

### Continue with Google (21 Dec 2026)

- On the login and sign-up pages (`modules/auth/google.routes.ts`, code flow with PKCE, no extra package). An active team member with the same verified email is logged in; anyone else only creates a request that an admin approves; switched-off accounts are refused.
- Needs `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `api/.env`, and `<CENTER_WEB_ORIGIN>/api/auth/staff/google/callback` registered as a redirect URI. `CENTER_WEB_ORIGIN` must be the dashboard's address (port 3000 locally), not the website's.
- Tested with a stand-in for Google's token address (111 API tests). A real Google account has not been signed in yet.

### Logged-out pages, new layout (21 Dec 2026)

- Follows the owner's Stitch sample, in the existing orange and white: brand header and footer around the form; orange panel with the four services and four job stages (`components/AuthPanel.tsx`). Narrow screens show the panel under the form; its arrangement follows its shape.
- Deliberately left out of the sample: live figures (vendors online, average assign time), "OTP handover" and a language switch, because none of them exist. Password fields have show/hide.

### Logo (21 Dec 2026)

- Owner's choice: idea 5, "three-way bridge", mark with the name and tagline beside it, mark white on orange and name in orange, no black. `web/components/LogoMark.tsx` and `web/app/icon.svg` (favicon) hold the same drawing, redrawn from the logo board; replace both if original files arrive. The website uses the same mark and favicon (`website/components/LogoMark.tsx`, `website/app/icon.svg`).

## Password and email rules (21 Dec 2026)

- New passwords (sign-up, reset, Settings → Team) must pass `PASSWORD_RULES` in `shared`: 10+ characters, capital, small letter, number, symbol. Login does not re-check, so older passwords still work.
- Passwords are stored only as bcrypt hashes.
- Email fields check the format when the person leaves the box. That does not prove the mailbox exists (no verification email yet).
- Demo buttons (development only) fill the login boxes; they no longer log in by themselves.

## Email confirmation for sign-ups (21 Dec 2026)

- Migration `0005_email_verification`. Sign-up sends a link (24 h); `/verify-email` confirms it. An admin can only approve a confirmed request; the admin bell shows only confirmed ones.
- Each link stores the password typed with it. Unconfirmed requests are deleted after 24 h.
- Google sign-up and admin-made accounts count as confirmed.
- Needs `SMTP_HOST`/`PORT`/`SECURE`/`USER`/`PASS`/`FROM` (or `SMTP_URL`) to send real mail; `ADMIN_NOTIFICATION_EMAILS` are told when a confirmed sign-up is waiting; without it (development) the mail prints in the API terminal.


## Vendor apps (merged into this repo 22 Dec 2026)

The vendor web app (`vendor-web`, port 3002), the vendor mobile app (`vendor-mobile`, Expo), the shared texts (`i18n`) and the vendor API routes now live in this repo next to Center. Vendor tables come from migration `0006_vendor_app`. The merged code runs on its own database (`gizmo_vendor`); the earlier center-only database is kept untouched.

### Vendor app login

19b. Vendors log in with their **registered mobile number** and either a **6-digit SMS code** or a **password they set themselves** (optional, in Account). No vendor accounts are made from the app yet; Center adds vendors (self sign-up is vendor Step 2).
19c. **Codes:** valid 5 minutes; a new code cancels the old one; 5 wrong guesses kill a code; a code works once; 30 seconds between codes; at most 5 codes per number per hour; 20 code requests and 20 login tries per 15 minutes per network. Only a keyed hash (HMAC with `OTP_SECRET`) is stored, never the code.
19d. **Who can log in:** PENDING, APPROVED and SUSPENDED vendors (pending and suspended see a notice and, from Step 3, no jobs; job routes use `requireApprovedVendor`). **REJECTED** vendors can't log in, and rejecting a vendor in Center logs them out everywhere at once.
19e. **Sessions:** 30 days, extended when used (`VENDOR_SESSION_DAYS`). Setting a password logs out every other device. "Log out of all phones" ends all sessions.
19f. Vendor actions are recorded in `audit_logs` with `actor_vendor_id`; Center's Activity page shows them as "<business> (vendor app)".

### Vendor points, plan and money (vendor Step 4)

19g. Vendors **see** their points balance, active plan (days left), the plans on sale, the last 100 points changes and the money GizmoCare owes them (in-app payments minus commission, paid out, owed, payouts). They can't buy or recharge in the app yet: they call GizmoCare, and the team records it in Center as before. No staff names or internal payout notes are shown.
19h. **Support number** (`supportPhone` setting, admin): when set, the vendor apps show "Call GizmoCare" buttons. Empty = no button. Never hard-code a number.

### Vendor alerts (vendor Step 5)

19i. **What vendors are told:** new job, job taken back, document rejected, account approved, account paused, payout recorded, points running low (once, when the balance drops below the "low points" line in Center → Settings, default 20), plan ending in 3 days (once per plan). Every alert is saved in the vendor's **Alerts list** in both apps, whatever happens to the phone alert.
19j. **How:** the phone app gets a **push notification**. A **new job** also goes by **SMS** when no phone alert could be delivered (no app installed, alerts turned off, or the push failed). Other alerts never go by SMS (cost). Alerts and SMS **never contain customer details**: only the service, area and visit time.
19k. **Reliable sending:** the alert row is written in the same database transaction as the change (no change → no alert; a failed transfer sends nothing). A background job sends pending alerts right away and retries every 15 seconds, at most 3 tries. Center's lead page shows how the vendor was told ("Phone alert sent", "SMS sent", or "failed: call the vendor").
19l. **Phones:** the app registers its push address after login and on every start; it moves to whoever logs in on that phone; logging out (or "log out of all phones") removes it; at most 10 phones per vendor; addresses Expo reports as dead are deleted.
19m. **Live screens:** the vendor web app updates by itself (like Center) and pops up a card for new jobs; the phone app refreshes when an alert arrives and when opened. Browser notifications are not built (web-only vendors get the SMS backup).

### Build plan: vendor apps (web + Expo mobile together)

| Step | What | Status |
|---|---|---|
| V1 | **Login and foundations:** SMS code + password login, vendor sessions (cookie / Bearer), home (points, plan, services, areas, approval notice), account (password, language, log out everywhere), translation package, both apps | ✅ Done (21 Dec 2026) |
| V2 | **Sign-up and documents:** self sign-up, government ID, live selfie, address proof upload (private storage on the VPS disk, S3-ready), document review and approval rule in Center | ✅ Done (21 Dec 2026) |
| V3 | **Jobs:** transferred jobs list and details via `toVendorLeadView()`, visit / workshop / delivery stages, bill, direct payment, flag a customer | ✅ Done (21 Dec 2026) |
| V4 | **Points, plan and money; shop technicians:** balance and history, plan expiry, money owed and payouts; shops add technicians and give jobs to them | ✅ Done (22 Dec 2026) |
| V5 | **Alerts and launch checks:** new-job notifications (push + SMS), live updates, store builds (EAS) | ✅ Done (22 Dec 2026) |

### Launch checklist (vendor apps)

Before real vendors use the apps, someone must:

1. **WhatsApp (login codes and new-job alerts):** a WhatsApp Business account in Meta (business verification, a phone number for sending), a permanent access token and two approved templates: an "authentication" template for the login code (`WHATSAPP_OTP_TEMPLATE`) and a "utility" template for new jobs (`WHATSAPP_NEW_JOB_TEMPLATE`, variables {{1}} service, {{2}} area, {{3}} when). Set `MESSAGE_DRIVER=whatsapp`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATE_LANG` and a random 32+ character `OTP_SECRET`. SMS through MSG91 (`MESSAGE_DRIVER=msg91`) still works as a fallback. The WhatsApp sending code follows Meta's documented API but has not been tried against Meta yet: send one real code before launch.
2. **Expo / EAS:** create the Expo account and run `npx eas-cli@latest init` in `vendor-mobile` (writes the project id that push needs). Set `PUSH_DRIVER=expo` on the API (`EXPO_ACCESS_TOKEN` only if enhanced push security is on). Upload the Android FCM key and let EAS make the iOS push key.
3. **Store accounts:** Google Play Console and Apple Developer (company account), confirm the app id `in.gizmocare.partner`, store listing, privacy policy URL, screenshots.
4. **API address:** set the real `EXPO_PUBLIC_API_URL` in `vendor-mobile/eas.json` (placeholders: `https://api.gizmocare.in`, `https://staging-api.gizmocare.in`).
5. **Center settings:** fill in the support number.
6. **Server:** HTTPS for API, Center and vendor web; `VENDOR_WEB_ORIGIN`; nginx `client_max_body_size 9m;` and no buffering for `/live` and `/vendor/live` (`proxy_buffering off;`); daily backups of the database **and** `UPLOAD_DIR`.
7. **Test on real phones:** a development build (`eas build --profile development`) on one Android and one iPhone: login, push for a new job, tap opens the job, SMS backup with app alerts turned off.


---

### Vendor progress log (from the vendor build)

### Vendor Step 1 — Login and foundations, web + mobile (21 Dec 2026)

- **Built:**
  - Database (migration `0004_vendor_login`): `vendor_sessions`, `otp_codes`, `vendors.password_hash`, `vendors.language`, `vendors.last_login_at`, `audit_logs.actor_vendor_id`.
  - API: `POST /vendor-auth/otp`, `/vendor-auth/verify`, `/vendor-auth/password`, `/vendor-auth/logout`; `GET /vendor/me`, `/vendor/home`; `PUT /vendor/password`; `PATCH /vendor/prefs`; `POST /vendor/logout-all`. SMS sender (`lib/sms.ts`: log for development, MSG91 for production), safe-settings check at startup, hourly clean-up of old codes, rejected vendors logged out, vendor logins in Center's Activity log.
  - `i18n`: English text for the vendor apps, `createT()`, and a check that every language has every key.
  - `vendor-web` (port 3002): login (code or password, resend timer), home (approval notice, points and plan card, services, areas), account (details, language, set or change password, log out, log out of all phones), bottom tabs on phones and top tabs on desktop, installable (web manifest + icon). Jobs and Points tabs say "coming in the next update".
  - `vendor-mobile` (Expo SDK 58): the same screens with native tabs, the login token in secure storage, an offline screen with "Try again", pull to refresh on Home, GizmoCare app icon and orange splash screen.
  - Shared `formatPhone()` for showing numbers as "+91 98450 12345".
- **Tested:** 16 new API tests (99 total) plus 2 translation tests. They cover:
  - number checks and unregistered numbers;
  - only a hash stored; the 30-second wait and 5 per hour; 5 wrong guesses kill a code; expired and older codes fail; a code works once;
  - web cookie (httpOnly) vs mobile token; staff and vendor logins kept separate; home numbers; languages limited to ready ones;
  - password rules, other devices logged out, password login; logout and log out everywhere;
  - rejected vendors logged out at once and blocked; vendor name in the activity log.

  Browser click-through of vendor web at phone and desktop size (wrong number, unknown number, wrong code, right code, back to the page asked for, set password, log out, password login). The mobile app was bundled for Android and iOS, and its web build was clicked through at phone size (login, home, account, log out). Fresh database migrate + seed twice; typecheck, lint and all builds pass.
- **Found and fixed during testing:** a wrong code showed "Your session has ended" (the web app replaced the API's message on every 401); the phone number stayed in the code box after "Send code" (the browser reused the input); numbers showed as typed instead of "+91 …"; a phone with no internet at start-up would have been sent to the login screen (now an offline screen with "Try again").
- **Known gaps:** no real SMS until an MSG91 account is set up; the mobile app hasn't run on a real phone or emulator yet (bundles build; needs Expo Go or a development build); API error messages are English only; Jobs and Points tabs are placeholders until Steps 3–4.

### Vendor Step 2 — Sign-up and documents, web + mobile + Center (21 Dec 2026)

- **Built:**
  - Database (migration `0005_vendor_documents`): `vendor_documents` (one per vendor and kind) and `vendors.source` (CENTER / APP).
  - API:
    - sign-up: `GET /vendor-auth/options`, `POST /vendor-auth/signup/otp`, `POST /vendor-auth/signup`;
    - vendor documents: `GET /vendor/documents`, `PUT /vendor/documents/:kind` (raw file), `GET /vendor/documents/:kind/file`;
    - staff: `GET /vendors/:id/documents/:kind/file`, `POST /vendors/:id/documents/:kind/review`; approval rule 18a;
    - vendor detail and home include documents; the vendors list shows source and documents to review; `docsToReview` in the live counts.
    - Private storage (`lib/storage.ts`), file type check and metadata removal (`lib/files.ts`); a clear "too big" message.
  - Vendor web: "Become a partner" page (code, then business details), document checklist on Home (status, reason for rejection, upload or replace, front camera for the selfie on phones, photos shrunk before upload), link from login.
  - Vendor mobile: the same sign-up screen and checklist; camera (front for the selfie, camera only), photo-or-PDF picker for ID and address proof, photos shrunk to JPEG, the offer to open phone settings if the camera is blocked. Packages: `expo-image-picker`, `expo-image-manipulator`, `expo-document-picker`.
  - Center: Documents card on the vendor page (previews, open full size or PDF, approve, reject with a note, "ready to approve" notice), "App sign-up" and "N documents to review" tags in the vendors list, a count on the Vendors menu.
- **Tested:** 15 new API tests (114 total). They cover:
  - sign-up: switched-off areas, details checked before the code, wrong code, duplicate number, activity log entry;
  - uploads: a renamed program refused, PDF refused for the selfie, unknown kind, other content types still blocked, empty and over-8 MB files, GPS/phone data and PNG text removed, random file names, old file deleted on replace;
  - access: no login, another vendor, vendor on staff route, any staff can view;
  - review: early approval refused, editors only, rejection needs a note, vendor sees the reason (not the staff name), re-upload returns to review, approved documents locked, counts, approval after all three, Center-added vendors unaffected.

  Browser click-through of the whole flow on the vendor web app (phone size), uploading a 6.8 MB photo (shrunk on the device) through the Next.js proxy, and the Center review (reject → vendor sees reason → re-upload → approve all → approve vendor; early approval refused; menu count clears). The mobile app's Android and iOS bundles build, and its web build was clicked through (sign-up, PDF upload). Fresh database migrate + seed twice; typecheck, lint and all builds pass.
- **Found and fixed during testing:** after sign-up the web app went back to the login page (Next.js reused the Home page fetched before login; now a full page load after login and sign-up); files over 8 MB gave a generic error (now "too big"); sign-up could have accepted switched-off services or areas, or failed on a repeated pick; the "open settings" button had the wrong label; a "checked within 2 working days" promise was removed from the text.
- **Known gaps:** camera and file picking not yet tried on a real phone; no automatic liveness check; no SMS to the vendor when a document is rejected or they're approved (Step 5, alerts).

### Vendor Step 3 — Jobs, web + mobile (21 Dec 2026)

- **Built:**
  - Database (migration `0006_vendor_job_events`): `lead_events.actor_vendor_id`.
  - API: `GET /vendor/jobs?view=active|done`, `GET /vendor/jobs/:id`, `POST /vendor/jobs/:id/stage`, `PUT /vendor/jobs/:id/bill`, `POST /vendor/jobs/:id/payment` (direct only), `POST /vendor/jobs/:id/flag`. Job, bill, payment and flag functions take a vendor actor and check ownership under the lock. Home includes the number of active jobs. Center's history and activity show vendor actions by name.
  - Vendor web: Jobs page (To do / Done), job page (call and Open in Maps buttons, address, problem, points used, "What happened?" stage choices with a note (reason required if not repaired), bill editor with parts, labour, part quality, warranty and a live total, bill summary with bill number and payment, "Customer paid me ₹X", report a problem with the customer, history), jobs on Home.
  - Vendor mobile: the same, with a job screen (`job/[id]`) and lists that refresh when you come back to them.
- **Tested:** 10 new API tests (124 total). They cover:
  - only your own transferred jobs; other vendors and waiting leads give "not found"; staff can't use vendor job routes;
  - history hides staff names and internal notes;
  - the same stage rules; bill rules (part quality, warranty); Center sees the vendor's name on their actions;
  - in-app payment refused; direct payment completes the job without commission, with a bill number; paid bill locked; to-do / done lists and Home count;
  - flag once, with the vendor shown in Center; other vendors can't flag;
  - a reassigned job disappears and can't be touched, and the next vendor sees only their part of the history;
  - a paused vendor can finish a job.

  Browser run on the vendor web app at phone size: Center transfers a job → vendor sees it on Home → workshop → delivered → bill (missing quality shows the exact message) → direct payment → report customer → Done tab; Center history shows 5 vendor actions. The mobile app's Android and iOS bundles build, and its web build ran a job from Home to payment. Fresh database migrate + seed twice; typecheck, lint and all builds pass.
- **Found and fixed during testing:** bill errors only said "Some fields are not valid" (now the exact problem, e.g. "Pick the part quality"); a bulk edit had briefly broken Center's reassign (caught by typecheck before any run).
- **Known gaps:** vendors aren't alerted when a new job arrives (Step 5); shop technicians can't be given jobs yet (Step 4); no in-app payment yet.

### Vendor Step 4 — Points, plan, money and shop technicians, web + mobile (22 Dec 2026)

- **Built:**
  - Database (migration `0007_vendor_technician_jobs`): `leads.vendor_technician_id` (must belong with a vendor assignment; cleared on reassign). New history type `TECH_ASSIGNED`. New setting `supportPhone`.
  - API: `GET /vendor/wallet`, `GET/POST /vendor/technicians`, `PATCH /vendor/technicians/:id` (shops only), `POST /vendor/jobs/:id/technician`. Job lists and details include the technician; Center's lead detail shows `vendorTechnician`; home includes the support number.
  - Vendor web: Points & money page (balance with low warning, plan with days left and "ends soon" warning, plans on sale with "Call GizmoCare to buy", money owed/share/commission/paid out with payouts, points history linking to jobs); "Your technicians" page (add, edit, switch off/on, jobs per technician) from Account; a Technician card on job pages for shops.
  - Vendor mobile: the same Points & money tab, technicians screen and technician card.
  - Center: support number in Settings; the technician's name and number on a transferred lead; "Given to technician …" in the history; the hand-over note now points to the Partner app.
- **Tested:** 10 new API tests (134 total). They cover:
  - wallet: balance, plan and days left, plans on sale (cheapest first, switched-off plans hidden), points history with job names and notes, money owed after an in-app payment and a payout, no staff names or payout notes, only the vendor's own, the support number (checked format, admins only);
  - technicians: shops only, add/edit/switch off, duplicate number refused, other shops can't touch them, Center sees them;
  - giving jobs: shops only, only your own active technicians, already-has-it, take off, completed jobs fixed, reassign clears the technician, Center shows who.

  Browser run: support number set in Center → "Call GizmoCare to buy" in the vendor app; points history; adding technicians (duplicate number refused); giving a job to a technician; Center showing the technician and history; a solo vendor sees no technician pages. The mobile app's Android and iOS bundles build; its web build ran the Points tab, adding a technician and giving a job. Fresh database migrate + seed twice; typecheck, lint and all builds pass.
- **Found and fixed during testing:** a technician's job count was always 0 (a sub-count read the wrong `id`; see §8); job lines in points history repeated an automatic note.
- **Known gaps:** no in-app buying; technicians aren't notified; the sample seed's technician numbers have 11 digits, so they show unformatted.

### Vendor Step 5 — Alerts and launch checks, web + mobile + Center (22 Dec 2026)

- **Built:**
  - Database (migration `0008_vendor_alerts`): `vendor_alerts` (kind, data, lead, read, push and SMS status, tries) and `vendor_push_tokens`.
  - API: `lib/alerts.ts` (`queueAlert` in the same transaction, `deliverPendingAlerts` via Expo push with SMS backup for new jobs, `alertPlansEnding` hourly); alerts added to transfer, low points, reassign, document rejection, approval/pause and payouts; `GET /vendor/alerts`, `POST /vendor/alerts/read`, `POST`/`DELETE /vendor/push-tokens` (max 10 phones); `GET /vendor/live`; new settings `PUSH_DRIVER`, `EXPO_ACCESS_TOKEN`, `MSG91_NEW_JOB_TEMPLATE_ID` (production refuses `PUSH_DRIVER=log`). Alert wording lives in `i18n` (`alertText`).
  - Vendor web: live updates and a pop-up for new jobs, a bell with the unread count, an Alerts page (opens the job, "Mark all as read").
  - Vendor mobile: `expo-notifications` (asks permission after login, Android "New jobs" channel with sound, tapping an alert opens the job), Alerts screen, Alerts button with count on Home, Home refreshes when an alert arrives; skipped on web and in Expo Go on Android (needs a development build).
  - Center: "Vendor told" card on the lead page.
  - Launch: `eas.json` (development / preview / production), app version and build numbers, white notification icon, unneeded Android permissions removed (microphone, storage, overlay), iOS encryption answer set; launch checklist above; `pnpm audit` run.
- **Tested:** 14 new API tests (148 total): approval alert; phone-less vendor gets in-app + SMS without customer data; phone registered gets push and no SMS; a failed transfer sends nothing; low points once; job taken back; payout and pause; plan ending once per plan; document rejected; mark read and each vendor sees only their own; a phone moves between vendors and is removed on logout; max 10 phones; gives up after 3 tries; live stream reaches only the right vendor.
  Browser run: the vendor web app sitting on Home while Center transfers a job → pop-up and the job appear without reloading, bell count goes up; Alerts page, Mark all as read, alert opens the job; Center shows "SMS sent (app alerts not turned on)". The mobile web build ran the Home Alerts button and Alerts screen; Android and iOS bundles build. Fresh database migrate + seed twice; typecheck, lint and all builds pass.
- **Found and fixed during testing:** the mobile web build crashed on login because the notifications package has no "last tapped alert" on web (setup now skipped on web); the mobile linter scanned the web build folder.
- **Known gaps:** push can only be tried on a real phone with a development build after `eas init`; no browser notifications; technicians aren't alerted.


## Customer website (merged into this repo 24 Dec 2026)

The architect's `customer-web` app (port 3003 here) and its API routes (`/public/catalog`, `/public/booking-check`, `/customer-auth/*`, `/customer/*`) were merged into this repo. It sits beside the older `website/` app, which uses `/public/options`, `/public/bookings` and `/public/vendor-applications` (no SMS check, no My bookings). Migration `0007_customer_sessions`. `createLead(body, staffId?, { maxOpenForCustomer })` keeps Center's other-area and optional-problem handling.

### Customer website (customer Step 1)

21a. Customers **book on the website** (`customer-web`): service, problem, area (switched-on areas only), day (today up to 30 days ahead), slot, full address, name, optional email. The booking becomes a normal **waiting lead** (`source` WEB) through the same `createLead()` as phone bookings, so every lead rule (timer, booking time, rule 4d) applies. Center gets it live like any new lead; its history says "Customer (website)" (`actorType` CUSTOMER).
21b. **The phone number is verified by SMS code** before the booking is saved (purpose `CUSTOMER_LOGIN`, same code limits as rule 19c). The number used is always the verified one, never one typed in a form. No passwords for customers.
21c. **At most 3 bookings waiting per number** (`MAX_OPEN_BOOKINGS`), checked with the customer row locked so two bookings at once can't slip past. Plus 10 bookings per hour per network.
21d. **Customer sessions** belong to the verified phone number (`customer_sessions`, cookie `gc_customer_session`, 90 days, sliding), not to a customer row: the row is made with the first booking. A customer sees **every booking with their number**, including ones the team typed in from phone calls, and nothing else (another number's booking looks like "not found").
21e. Customers see a **simple stage** (`customerStage()`): Finding a technician → Technician confirmed → In the workshop / Repaired / Couldn't be repaired → Completed; or Cancelled / Couldn't be booked. Booking number shown to customers: `GC-` + first 6 characters of the lead id (`bookingRef()`).
21f. The public site never shows vendor point costs, staff names or anything about vendors. Prices shown = the service's visit charge.

### Customer Step 1 — Website and booking (23 Dec 2026)

- **Built:**
  - Database (migration `0009_customer_sessions`): `customer_sessions`.
  - API: `GET /public/catalog` (switched-on services with visit charge, areas, support number, server time), `POST /public/booking-check` (checks the form, creates nothing), `POST /customer-auth/otp` · `/verify` · `/logout`, `GET /customer/me`, `GET /customer/bookings` · `/customer/bookings/:id`, `POST /customer/bookings`. Lead creation moved into `createLead()` (used by Center and the website). New settings `CUSTOMER_WEB_ORIGIN`, `CUSTOMER_SESSION_DAYS`.
  - `i18n`: `customer-en.ts` + `createCustomerT()`; shared `customerStage()`, `bookingRef()`, `MAX_OPEN_BOOKINGS`.
  - `customer-web` (port 3003): home page from the design (real services and visit charges, quick booking form, how it works, trust, AMC/store marked "Coming soon", become-a-partner link to the vendor app), booking page (service cards, problem, area, Today/Tomorrow/another day, slots that are over greyed out, address, name, email, visit charge note; errors shown before the SMS step), phone verification (code, resend timer, change number), confirmation, My bookings, booking page with a 4-step progress bar and "Call us", login, log out, not-found page.
- **Tested:** 13 new API tests (161 total): public catalog (no point costs, switched-off hidden), form check creates nothing, code rules, httpOnly cookie + hashed token, logins kept apart (staff, vendor, customer), logout, booking needs verification, verified phone always used, Center sees it as a website lead with "Customer (website)" history and a running timer, same field checks as phone bookings, returning customers (name kept, new name noted, phone-call bookings listed), 3 waiting limit and freeing a place, two bookings at once, only your own bookings, stages.
  Browser run: phone-size home → quick form → booking form pre-filled → empty fields flagged before the SMS → wrong code message → booked → confirmation; Center's inbox showed the booking and the "New lead" pop-up without reloading; My bookings; second booking without the SMS step; someone else's booking → not found; log out. Desktop home checked at 1440px. Fresh database migrate + seed twice; typecheck, lint and all builds pass.
- **Found and fixed during testing:** My bookings crashed (a browser-only date helper was used on the server).
- **Known gaps:** customers can't cancel or change a booking online yet (they call); no technician name or bill yet (C2); English only; AMC and store are "Coming soon"; no privacy/terms pages yet. One older test ("plans and points" in `api.test.ts`) failed once and passed on rerun: worth watching for a timing issue.


### Customer Step 2 — Track and manage (23 Dec 2026)

- **Built:**
  - API: `POST /customer/bookings/:id/cancel` (reason list + note), `POST /customer/bookings/:id/reschedule`, `PATCH /customer/me`, `GET /customer/live`. Booking detail now has `technician`, `bill`, `timeline`, `canCancel`, `canReschedule` (`customer/customer-view.ts`). Center's cancel uses the same `cancelWaitingLead()`. No database change.
  - Shared: `customerCancelSchema` + reasons, `customerRescheduleSchema`, `customerProfileSchema`, timeline kinds, `CustomerBill`, `CustomerTechnician`.
  - Customer website: booking page with "Change time" and "Cancel booking" (while finding a technician), technician card, bill card (parts with quality, labour, visit-charge note, total, paid/unpaid, warranty), history, live updates; "Your details" page; the help note changes once a technician is booked.
- **Tested:** 7 new API tests (168 total): cancel (reason needed, not someone else's, once only, Center sees the customer's reason), no cancel/change after transfer, change time (rules, same time refused, timer not reset, Center history), the full repair as the customer sees it (technician and shop technician name, workshop, bill, paid, bill number, history) with a leak check (notes, staff names, commission, points, phone numbers), reassigned and in-house jobs, account editing, live stream only for the customer's own bookings.
  Browser run at phone size: book → change time → Center transfers while the page is open (technician card appears without reloading, buttons disappear) → repaired, bill and payment appear live → history; second booking cancelled (reason required); name changed and seen in Center. Desktop check of a completed booking. Fresh database migrate + seed twice; typecheck, lint and all builds pass.
- **Found and fixed during testing:** the "Booking received" banner stayed on a completed booking opened from the confirmation link; the "a technician is booked, call to change" note showed on finished jobs; the vendor's name showed twice when the shop hadn't named a technician; the ownership check in cancel/change time wasn't awaited (caught in review before any test).
- **Known gaps:** no SMS/WhatsApp to the customer; no online payment yet (C3); English only.


### Customer Step 3 — Online payment (23 Dec 2026)

- **Built:**
  - Database (migration `0010_payment_orders`): `payment_orders` (order per payment window: amount, provider, provider order/payment ids, status CREATED/PAID/STALE/NEEDS_REVIEW/FAILED, review reason).
  - API: `lib/payments.ts` (drivers `test` / `razorpay` / `off`; Orders API with Basic auth; checkout and webhook signature checks with constant-time compare), `modules/payments` (`startCheckout`, `applyPayment` (once only, lead row locked first like bill saving), `onlinePaymentsFor`, webhook route mounted before the JSON parser), customer routes `POST /customer/bookings/:id/pay`, `/pay/verify`, `/pay/test-complete` (test driver only), `recordPaymentInTx()` shared with Center, new vendor alert `CUSTOMER_PAID`, Center lead detail `onlinePayments`, production refuses `PAYMENT_DRIVER=test` and missing Razorpay keys.
  - Customer website: "Pay ₹X online" on an unpaid bill (Razorpay window loaded only when paying; a test dialog in development), messages for paid / failed / closed / not confirmed, the "couldn't be matched, don't pay again" notice.
  - Center: "Online payments" card on the lead page (paid, failed, and red "money received, not applied" with the reason and payment id; "test mode" tag).
- **Tested:** 10 new API tests (178 total): when payment is possible (bill ready, own booking, switched off), exact total and re-used order, failed then paid, completes the job once (commission, bill number, Center history "Customer (website)", vendor alert, money owed to the vendor), in-house no commission, bad signature, bill changed while paying → review, cash paid meanwhile → review, Razorpay order made with the key (fetch stubbed), checkout signature with the right/wrong secret, webhook doesn't pay twice, webhook alone completes a payment, bad webhook signature, wrong amount → review, unknown order acknowledged, provider error message, production refuses test mode / missing keys.
  Browser run at phone size (test mode): pay button on the bill → failed attempt message → paid → "Paid online", Completed; bill edited while paying → warning, no pay button, new total; Center shows the red review card and the paid/failed history. Fresh database migrate + seed twice; typecheck, lint and all builds pass.
- **Not tried here:** a real Razorpay payment (this workspace can't reach Razorpay; the code follows Razorpay's documented Orders API and signature rules and is tested with a stand-in). Do launch checklist item 7 with test keys first.
- **Known gaps:** no refund button (refund in the Razorpay dashboard, then record it); no receipt by SMS/email; English only.

### Customer Step 4 — AMC plans (23 Dec 2026)

- **Built:**
  - Database (migration `0009_amc_and_store`): `amc_plans`, `amc_contracts`, `leads.amc_contract_id`, `bills.amc_vendor_fee_paise`, payment method `AMC_COVERED`, `payment_orders` can be for a plan (`amc_contract_id`, check: a bill OR a plan).
  - API (`modules/amc`): `GET/POST/PATCH /amc-plans` (editors change), `GET /amc-contracts?status=&q=`, `GET /amc-contracts/:id`, `POST /amc-contracts` (sell by phone), `/:id/activate`, `/:id/cancel`; `GET /public/amc-plans` (no vendor fee); `GET/POST /customer/amc`, `/customer/amc/:id/pay`, `/pay/verify`, `/pay/test-complete`, `/customer/amc/:id/visits`. Payments now apply to bills or plans (`applyPayment`, `startAmcCheckout`). AMC rules in transfer (no points/plan), suggestions (0 points), bill (visit charge 0), payment (`AMC_COVERED`, vendor fee), vendor money (AMC fees), vendor job (`amc`), lead list/detail (`amcPlanName`), customer booking (`amcPlanName`, visit charge 0). `createLead()` takes an AMC check run inside its transaction. Seed adds 3 sample plans.
  - Center: AMC plans card on Plans & points; new **AMC** page (tabs Active / Waiting for payment / Ended / Cancelled / All, search, Sell a plan, Mark paid, Cancel); "AMC" chip in Leads and on the lead page; "Covered by the AMC plan" as the only payment choice for a ₹0 AMC bill; AMC visit fees in the vendor money card.
  - Vendor web + mobile: AMC note on the job ("no visit charge, no points, GizmoCare pays you ₹X"); "Mark visit done (covered by the plan)" for a ₹0 bill; "Covered by the AMC plan" on paid bills.
  - Customer website: **AMC plans** page (plan cards → details → verify number → pay), "Your plans" on My bookings (valid till, visits used bar, Book a service visit, visit booked link, complete payment), AMC tag and "Covered by your plan" on visit bookings, AMC link in the header and footer, home page AMC card with real prices.
- **Tested:** 11 new API tests (189 total): plan rules and roles, public list hides fee and off-sale plans, buy (unpaid → paid → active 12 months, details updated, same order re-used, someone else's order refused, price change doesn't touch bought plans, Center list), contract dates (month ends, leap day), visit lands in the inbox tagged AMC with the plan's address, one open visit at a time, no points / vendor without a plan can take it, ₹0 bill covered by the plan, vendor fee owed, parts paid online with commission plus the fee, `AMC_COVERED` refused for normal jobs, visits used / cancelled visits returned / end date / ended plans, phone sale, mark paid, cancel, a late online payment for an already-paid plan → review.
  Browser run: home AMC card → plans page → buy AC care (details, SMS code, test payment) → "Your plans" active → book a visit → booking with AMC tag; Center AMC page row, Plans card, AMC chip in Leads and on the lead; transfer with 0 points; vendor web shows the AMC note and "Mark visit done"; vendor fee in Center's money card; the customer's plan shows 1 of 3 visits used. Fresh database migrate + seed twice; typecheck, lint, all builds and the phone app's Android/iOS bundles pass.
- **Found and fixed:** the occasionally failing "plans and points" test: points history rows written at the same moment could list out of order (now stamped at the real write time). Center's visits column wrapped.
- **Known gaps:** no renewal reminder; no refund flow for cancelled plans; the customer can't cancel a plan online; English only.

### Customer Step 5 — Store (23 Dec 2026)
- **Built:**
  - Database (migration `0009_amc_and_store`): `store_products` (photo key, stock ≥ 0), `store_orders` (address, delivery charge, total check, courier, tracking, timestamps), `store_order_items` (name/price copied), `payment_orders.store_order_id` (exactly one target: bill, plan or store order). Settings: delivery charge, free-delivery limit.
  - API (`modules/store`): `GET/POST/PATCH /store-products`, `PUT /store-products/:id/image` (JPEG/PNG/WebP up to 3 MB, type checked from the bytes, details stripped); `GET /store-orders?status=&q=`, `GET /store-orders/:id`, `POST /:id/status` (any staff), `POST /:id/cancel` (admin, ops manager); `GET /public/store/products`, `/products/:id`, `/products/:id/image`; `GET/POST /customer/store/orders`, `GET /customer/store/orders/:id`, `/pay`, `/pay/verify`, `/pay/test-complete`. Payments apply to store orders (stock taken, or NEEDS_REVIEW). Seed adds 5 sample products (one with 3 left, one out of stock).
  - Center: **Store** page (Orders tabs To pack and ship / Waiting for payment / Delivered / Cancelled / All, search, Mark packed / shipped with courier and tracking / delivered, Cancel; Products table with photos, add/edit, photo upload); delivery charge settings.
  - Customer website: store page (category chips, search, delivery note), product page (MRP and % off, quality, warranty, quantity), cart (header cart count), checkout (address checked before the SMS step → verify → pay), order page (Confirmed / Packed / Shipped / Delivered bar, courier + Track link, items, address, Call us), "Your orders" on My bookings, Store link in header/footer, home store card live.
- **Tested:** 10 new API tests (199 total): product rules and roles, public list hides stock and off-sale items, photo upload, order prices from the database and delivery charge, stock limits, pay → stock taken, sold out during payment → review, status moves, cancel returns stock, other customers' orders refused.
  Browser run (phone size for the customer): Center adds a photo → store page → tools filter → product → 2 to cart → cable → out of stock shown → cart (free delivery) → address (wrong pincode caught) → SMS code → test payment → order page, cart emptied; Center packs and ships with Delhivery tracking → customer sees tracking and "On the way" under Your orders; stock went down. Fresh database migrate + seed twice; typecheck, lint and all builds pass.
- **Known gaps:** no COD, courier API, GST invoice, returns flow or refund button; no stock alerts for the team; product photos are one per product.

### Customer Step 6 — Hindi and Kannada, SEO pages, launch checks (23 Dec 2026)
- **Built:**
  - Shared/API: settings `companyLegalName`, `companyAddress`, `supportEmail` (in `/public/catalog` as `company`) (the launch-check endpoint and its Settings card were removed on 30 Dec 2026; the launch steps live in this file); `CUSTOMER_LANGUAGES`, `SERVICE_SLUGS`. No database change.
  - `packages/i18n`: new English keys (service pages, contact, legal labels, page titles, error page), full `customer-hi.ts` and `customer-kn.ts`; tests for completeness and "nothing left in English".
  - Customer website: all pages moved under `app/[lang]`; `proxy.ts` language routing; language menu (header) and links (footer); Noto Sans Devanagari / Kannada next to Inter Tight; skip-to-content link; dates in each language; translated titles and descriptions; canonical + hreflang; four service pages; Contact, Privacy, Terms, Cancellation and refunds, Shipping and delivery; new footer (services, company, policies, languages, © legal name); sitemap.xml, robots.txt, share image (`public/og.png`), structured data; error page; global 404 in three languages; security headers; compact phone header.
  - Center: "Company details on the website" form in Settings; the support number is now labelled for customers and vendors.
- **Tested:** 2 new API tests (201 total): company details (admin only, email checked, trimmed, shown publicly) and the launch check (admins only, items, no password hashes). i18n tests (5). Browser run at phone size: English → Hindi through the menu (cookie, `<html lang="hi">`, plain address now opens Hindi) → a full **booking in Hindi** (quick form → form → SMS code → confirmation and My bookings in Hindi, Hindi dates) → Kannada service page with live price, areas and FAQ → Kannada store and cart → Hindi privacy page with the English-only note → back to English from the footer; a logged-out visitor sent to the Kannada login page; 404s; Center launch card (3 → 4 of 14 after saving company details) and contact/terms/shipping pages showing the saved details and live delivery charges. Accessibility scan (axe, WCAG A/AA) on 9 pages in 3 languages: no serious or critical problems. Production build checked: routing, redirects, sitemap, robots, headers (HSTS). Typecheck, lint, all builds, fresh database migrate + seed twice; `pnpm audit` unchanged (3 Expo build-tool warnings).
- **Found and fixed:** Kannada header buttons wrapped on phones (My bookings is an icon there now); a navigation warning on service pages (content wrapped in a placeholder; still built ahead of time).
- **Known gaps:** vendor apps still English; server error messages English; translations and policies need native-speaker and lawyer checks; no area pages; the global 404 (unknown addresses) can't know the language, so it shows all three.

### Old website removed (29 Dec 2026)

- The first public site (`website/`, port 3001) and its API routes (`/public/options`, `/public/bookings`, `/public/vendor-applications`, with their tests and shared schemas) were deleted. `customer-web` (3003) replaces the booking form; vendors sign up in `vendor-web` (3002).
- Ports now: API 4000, Center 3000, vendor web 3002, customer web 3003. Port 3001 is unused.
