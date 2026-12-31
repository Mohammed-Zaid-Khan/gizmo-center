# Deploying GizmoCare Center

Two parts, two hosts:

| Part | Folder | Host |
|---|---|---|
| Center website (Next.js) | `center/web` | **Vercel** |
| API (Express, always on) | `center/api` | **Railway** (or Render, or any server with Docker) |
| Database | — | **Neon** (already running) |

The API can't run on Vercel: it runs background jobs every few seconds (lead timers, alert emails,
plan expiry), keeps live-update connections open and saves uploads to disk. Vercel stops code
between requests and wipes its disk.

Deploy the **API first**: the website needs its address.

---

## 1. API on Railway

1. railway.com → **New Project → Deploy from GitHub repo** → pick `gizmo-center`.
2. Service **Settings**:
   - **Root Directory:** `center`
   - **Builder:** Dockerfile. **Dockerfile Path:** `api/Dockerfile`
   - **Networking → Generate Domain** (gives `https://something.up.railway.app`), port `4000`.
3. **Volume:** add a volume to the service, mount path `/data`. Uploads (vendor documents,
   product photos) are kept there. Without it they are lost on every deploy.
4. **Variables** (copy the values from your local `api/.env`; the ones marked ★ change for production):

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | your Neon URL (same as local) |
   | `NODE_ENV` ★ | `production` |
   | `PORT` | `4000` |
   | `CENTER_WEB_ORIGIN` ★ | the Vercel address, e.g. `https://gizmo-center.vercel.app` (fill in after step 2, then redeploy) |
   | `TRUST_PROXY` ★ | `2` |
   | `OTP_SECRET` ★ | a new random value, 32+ characters (e.g. run `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) |
   | `MESSAGE_DRIVER` ★ | `off` (until WhatsApp is set up) |
   | `PUSH_DRIVER` ★ | `off` |
   | `PAYMENT_DRIVER` ★ | `off` (until Razorpay is set up) |
   | `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `SMTP_FROM_NAME` | your Gmail settings (same as local) |
   | `ADMIN_NOTIFICATION_EMAILS` | your email |
   | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | only if you use "Continue with Google" |
   | `SEED_DEMO_USERS` | `false` |

   `UPLOAD_DIR` is already set to `/data/uploads` by the Dockerfile.
5. Deploy. Each start applies new database migrations, then starts the API.
   Check: open `https://<railway-domain>/health`. It should say `{"ok":true,"db":"up"}`.

If a required setting is missing, the API refuses to start and the Railway log lists what to fix
("Unsafe production settings: …").

**Render instead of Railway:** New → Web Service → the repo → Runtime **Docker**, Root Directory
`center`, Dockerfile Path `api/Dockerfile`; add a **Disk** mounted at `/data`; same variables.
Choose an always-on instance (the free one sleeps, which stops the background jobs).

---

## 2. Center website on Vercel

1. vercel.com → **Add New → Project** → import `gizmo-center`.
2. **Root Directory:** `center/web` (Vercel finds the pnpm workspace above it by itself;
   `center/web/vercel.json` sets the install and build commands).
3. **Environment Variables:**

   | Variable | Value |
   |---|---|
   | `API_URL` | the Railway address from step 1, e.g. `https://something.up.railway.app` (no `/` at the end) |

   Set it **before** the first deploy: it is read when the site is built.
4. Deploy. Your address is shown at the end (e.g. `https://gizmo-center.vercel.app`).
5. Go back to Railway, set `CENTER_WEB_ORIGIN` to this address, and redeploy the API
   (password-reset links and Google login use it).

The browser only ever talks to the Vercel address: `/api/...` is passed on to Railway, so the
login cookie stays on the website's own domain.

---

## 3. After the first deploy

- **Create your account:** open `<vercel-address>/signup`. It's active at once, as Admin.
  Demo logins are always off in production.
- **Google login:** Google Cloud Console → APIs & Services → Credentials → your OAuth client →
  add `<vercel-address>/api/auth/staff/google/callback` to *Authorised redirect URIs*.
- **Custom domain later:** add it in Vercel → Domains, then update `CENTER_WEB_ORIGIN` on Railway
  and the Google redirect URI to the new address.
- **Every push to `main`** redeploys both automatically (if auto-deploy is on in each host).

## Checking the setup locally

```sh
# API in production mode (from center/api)
pnpm --filter @gizmocare/api build
NODE_ENV=production MESSAGE_DRIVER=off PUSH_DRIVER=off PAYMENT_DRIVER=off OTP_SECRET=<random 32+> node --env-file=.env dist/server.js

# API image (Docker Desktop running; from center/)
docker build -f api/Dockerfile -t gizmocare-api .

# website production build (from center/web)
API_URL=https://api.example.com pnpm build
```
