# GizmoCare

> **Folder layout (21 Dec 2026):** this folder holds the Center: `api/`, `web/` and `shared/`. The public website is in `../website`.

Repair-services platform for Bengaluru: customers book home repairs for phones, computers, ACs and refrigerators, and GizmoCare matches them with verified vendors or its own technicians.

This repo holds every GizmoCare app. **Read [`Agent.md`](Agent.md) before making changes:** it has the business rules, code rules and progress log. **Built so far: all 6 steps of GizmoCare Center** (the ops team dashboard): login, pages to manage vendors, points, plans, technicians, areas, the team and lead rules, the lead inbox with live timers, assigning leads to vendors (taking their points) or in-house technicians, tracking each job through the visit, bill and payment (with reassigning), live updates, customer flags, vendor payouts, reports and an activity log.

## What's inside

```
api/      Express API, also used by the website (port 4000)
web/      GizmoCare Center, the ops dashboard (port 3000)
shared/   Types and input checks used by api and web
auth-ui/  Login and sign-up page design
i18n/     App texts in English, Hindi and Kannada (the API uses them for vendor alerts)
```

| Part | Tools |
|---|---|
| Frontend | Next.js 16 (App Router), React 19, Tailwind CSS 4, TypeScript |
| Backend | Node.js, Express 5, TypeScript |
| Database | PostgreSQL on Neon (online), Drizzle ORM |
| Checks | Zod (same rules on the frontend and the API) |
| Packages | pnpm workspaces |

## Run it on your computer

You need **Node.js 20+**, **pnpm** (`npm i -g pnpm`) and a PostgreSQL database. We use **Neon** (neon.tech): create a project and copy its connection string.

```bash
# 1. install everything
pnpm install

# 2. settings: copy the examples, then put your Neon connection string in DATABASE_URL in api/.env
cp api/.env.example api/.env
cp web/.env.example web/.env.local

# 3. create the tables and add starter data
pnpm db:migrate
pnpm db:seed

# 4. start the API and the Center together
pnpm dev
```

Open **http://localhost:3000/signup** and create your account (it's an Admin straight away).

**Demo logins (local only):** set `SEED_DEMO_USERS=true` in `api/.env` and run `pnpm db:seed`. In development the login page then has a one-click Admin button. Production builds don't show them.

The seed adds the 4 services, 7 Bengaluru areas, 3 plans, 5 vendors and 2 in-house technicians. **Everything marked "Sample", plus the point costs, visit charges and plan prices, is made-up test data.** Change it before launch.

## Tests

The API tests run on a separate database, so your data is never touched. Create an empty database for them (for example a second Neon database), put its connection string in `TEST_DATABASE_URL` in `api/.env`, then:

```bash
pnpm test
```

## Useful commands

| Command | What it does |
|---|---|
| `pnpm dev` | Runs the API and the Center with live reload |
| `pnpm test` | API tests (on a separate `gizmocare_test` database: create it once, see below) |
| `pnpm build` | Production build of both |
| `pnpm typecheck` | Checks types in every package |
| `pnpm lint` | Lints the Center |
| `pnpm db:generate` | After you change `api/src/db/schema.ts`, makes a new migration file |
| `pnpm db:migrate` | Applies migrations to the database |
| `pnpm db:seed` | Adds starter data (safe to run more than once) |

## How the pieces fit

- The **browser only talks to the Center** (`localhost:3000`). Calls to `/api/...` are passed on to the Express API by Next.js. So the login cookie belongs to the Center's own address, and you never deal with cross-site cookie problems.
- **Login** uses a random session token in an `httpOnly` cookie. Only a hash of the token is saved in the database, so a database leak doesn't leak working logins. Logging out deletes the session.
- **Every API request checks the session.** The Center's `proxy.ts` only does a quick "is there a cookie?" check to send people to the login page faster.
- **Requests that change data must be JSON.** This blocks a basic cross-site trick where another website submits a form using your cookie.
- **Login is rate-limited** to 10 tries per 15 minutes per IP.

## Database rules

- IDs are UUIDs. Money is stored in **paise** (₹1 = 100).
- **Vendor points have no editable balance.** Every plan purchase, recharge or lead transfer adds a row to `points_ledger`, and the balance is the sum of those rows. Mistakes are fixed with an `ADJUSTMENT` row, never by editing a number.
- **Every lead keeps a history** in `lead_events`: who did what and when.
- A lead's address and the customer's phone must **never** go to a vendor until the lead is transferred to them (see the comment in `schema.ts`).

## API routes (so far)

| Method | Route | Who |
|---|---|---|
| GET | `/health` | anyone (checks the database too) |
| POST | `/auth/staff/login` | anyone (rate-limited) |
| POST | `/auth/staff/logout` | logged-in staff |
| GET | `/auth/staff/me` | logged-in staff |
| GET | `/dashboard/summary` | logged-in staff |
| GET | `/vendors?status=&service=&q=` · `/vendors/:id` | logged-in staff |
| POST · PATCH | `/vendors` · `/vendors/:id` | admin, ops manager |
| POST | `/vendors/:id/status` (approve, suspend, reject, pending) | admin, ops manager |
| POST · PATCH | `/vendors/:id/technicians` · `/vendors/:id/technicians/:techId` | admin, ops manager |
| POST | `/vendors/:id/subscriptions` (add plan) · `/vendors/:id/points` (recharge / adjust) | admin, ops manager |
| GET · PATCH | `/services` · `/services/:id` | read: staff · edit: admin, ops manager |
| GET · POST · PATCH | `/areas`, `/plans`, `/technicians` (in-house) | read: staff · edit: admin, ops manager |
| GET · POST · PATCH | `/staff` · `/staff/:id` · POST `/staff/:id/password` | admin |
| GET · PATCH | `/settings` | read: staff · edit: admin |
| GET · POST | `/leads?view=&serviceId=&areaId=&q=&page=` · `/leads` (new lead) | all staff |
| GET · PATCH | `/leads/:id` (edit while waiting) | all staff |
| POST | `/leads/:id/cancel` · `/leads/:id/notes` | all staff |
| GET | `/customers/lookup?phone=` | all staff |
| GET | `/leads/:id/suggestions` (ranked vendors + in-house technicians) | all staff |
| POST | `/leads/:id/transfer` (takes the vendor's points) · `/leads/:id/in-house` | all staff |
| POST | `/leads/:id/job` (visit outcome / delivered) · `/leads/:id/reassign` | all staff |
| PUT · POST | `/leads/:id/bill` · `/leads/:id/payment` | all staff |
| GET | `/live` (updates stream) · `/live/counts` | all staff |
| POST | `/leads/:id/flags` | all staff |
| GET · POST | `/flags` · `/flags/:id/review` | read: staff · review: admin, ops manager |
| GET · POST | `/vendors/:id/money` · `/vendors/:id/payouts` | read: staff · pay: admin |
| GET | `/reports/summary` | admin, ops manager |
| GET | `/activity` | admin |

**Live updates** need a direct database connection (not a connection pooler). Neon `-pooler` addresses are handled automatically; for other poolers set `LIVE_DATABASE_URL` in `api/.env`.

## Production notes

- Set `NODE_ENV=production`: the login cookie then only travels over HTTPS.
- Put the Center and the API behind HTTPS (for example nginx). The Center's `API_URL` should point at the API's internal address.
- API: `pnpm --filter @gizmocare/api build`, then `node --env-file=.env dist/db/migrate.js` and `node --env-file=.env dist/server.js`.
- Center: `pnpm --filter center-web build`, then `pnpm --filter center-web start`.

## Build plan for GizmoCare Center

1. ✅ **Foundation:** repo, database, staff login, dashboard frame with the vendor list
2. ✅ **Basic records:** manage services and point costs, areas, vendors, in-house technicians, plans, team members
3. ✅ **Lead inbox:** new leads with a countdown timer, adding leads from phone calls
4. ✅ **Assigning leads:** suggested vendors, transfer (takes points) or accept in-house, contact details unlock after transfer
5. ✅ **Job tracking:** visit, workshop, return, bill with part quality, payment
6. ✅ **Finishing touches:** live updates, timer alerts, flags, payouts, reports, activity log
