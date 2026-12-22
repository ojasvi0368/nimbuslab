# Deploying NimbusLab

Three accounts, about twenty-five minutes, no card at any step. Do them in this order — Vercel needs the database URL, so the database comes first.

Everything here uses the **second GitHub account** (`ojasvi0368`) that this project is pushed from.

---

## Step 0 — Push the code to GitHub

The SSH setup for the second account is already done. From the project folder:

```powershell
git init
git add .
git commit -m "NimbusLab: mini IaaS console"
git branch -M main
git config user.name "Ojasvi Yadav"
git config user.email "ojasviyadav2308@gmail.com"
git remote add origin git@github-nimbus:ojasvi0368/nimbuslab.git
git push -u origin main
```

`git config` without `--global` keeps these settings inside this folder only, so the other project on this computer is untouched.

Create the repository on GitHub first (signed in as `ojasvi0368`), **public**, with no README, no .gitignore and no licence — the push supplies all of that.

> **Check:** the commit must show your avatar on GitHub, not a grey outline. If it is grey, `ojasviyadav2308@gmail.com` is not verified on that account — add it under Settings → Emails, then run `git commit --amend --reset-author` and force-push.

### Commit as you go, not all at once

The marking scheme gives credit for a steady history. Rather than one giant commit, stage the work in pieces:

```powershell
git add config/ scripts/schema.sql
git commit -m "System parameters and database schema"

git add lib/capacity.js lib/placement.js
git commit -m "Capacity accounting and the best-fit/first-fit scheduler"

git add lib/vm-service.js lib/events.js
git commit -m "VM lifecycle, live migration and the event log"

git add lib/billing.js
git commit -m "Billing replayed from the event log"

git add app/
git commit -m "API routes and console pages"

git add lib/consolidation.js lib/autoscale.js lib/heatmap.js lib/nl-request.js
git commit -m "Bonus: consolidation, auto-scaling, heatmap, request parser"

git add README.md docs/ scripts/e2e-test.mjs
git commit -m "README, architecture diagram and end-to-end tests"
```

---

## Step 1 — Neon (the database)

1. Go to **neon.tech** → Sign up → **Continue with GitHub**, using the `ojasvi0368` account. No card is requested.
2. Create a project. Name it `nimbuslab`. Region: pick the one nearest you (Singapore or Mumbai if offered).
3. On the project dashboard, find **Connection string**.
4. **Turn on "Pooled connection"** (sometimes a checkbox, sometimes a dropdown marked *Pooled*). The host must contain **`-pooler`**. This matters: serverless functions open many short-lived connections, and the pooler is what stops them exhausting the limit.
5. Copy the whole string. It looks like:
   ```
   postgresql://neondb_owner:XXXXXXXX@ep-something-123456-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
   ```

Keep this window open — you need the string twice.

---

## Step 2 — Load the schema and demo data

On your own computer, in the project folder:

```powershell
Copy-Item .env.example .env.local
notepad .env.local
```

Fill in:

```
DATABASE_URL=postgresql://...-pooler...neon.tech/neondb?sslmode=require
JWT_SECRET=<paste the long random string from the command below>
ROLL_NO=2500320100788
```

Generate the secret:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Then:

```powershell
npm install
npm run db:setup
```

It should print the table counts and the four logins. If it hangs, the connection string is wrong or you copied the non-pooled one.

Check it locally before going anywhere near Vercel:

```powershell
npm run dev
```

Open `http://localhost:3000`, sign in as `admin@abes.ac.in` / `Admin@12345`, and confirm the host pool shows four hosts at 24 vCPU each. Then `http://localhost:3000/health` should return your roll number.

---

## Step 3 — Vercel (frontend and API, one deployment)

1. Go to **vercel.com** → Sign up → **Continue with GitHub**, as `ojasvi0368`. Choose the **Hobby** plan. No card.
2. **Add New → Project** → Import `nimbuslab`.
3. Vercel detects Next.js by itself. Leave the framework preset, build command and output directory exactly as they are.
4. Before clicking Deploy, open **Environment Variables** and add three:

   | Name | Value |
   |---|---|
   | `DATABASE_URL` | the same pooled Neon string |
   | `JWT_SECRET` | the same long random string |
   | `ROLL_NO` | `2500320100788` |

   Leave them applied to all three environments (Production, Preview, Development).
5. **Deploy.** First build takes two to three minutes.

> You do **not** add `VERCEL_GIT_COMMIT_SHA`. Vercel injects it from the commit it built, which is exactly what makes `/health` proof that the deployment came from your repository.

---

## Step 4 — Verify, then write the links down

Replace `<app>` with the domain Vercel gave you.

```powershell
curl https://<app>.vercel.app/health
```

Expected, with a real seven-character commit:

```json
{"roll_no":"2500320100788","problem":1,"commit":"a1b2c3d"}
```

Then check by hand:

- `https://<app>.vercel.app` — the login page loads
- Sign in as the admin — the four hosts appear with 24 vCPU each
- Create a VM — it is placed, and the bars move
- Billing — a non-zero total
- Admin → heatmap — coloured cells, not all blank

If `/health` works but the console shows a database error, `DATABASE_URL` is missing or wrong in Vercel. Fix it under **Settings → Environment Variables**, then **Deployments → ⋯ → Redeploy**. Environment variables are only read at build and run time, so a change needs a redeploy.

### For the submission form

| Form field | What to paste |
|---|---|
| Deployed frontend URL | `https://<app>.vercel.app` |
| Backend `/health` URL | `https://<app>.vercel.app/health` |
| Public GitHub repository URL | `https://github.com/ojasvi0368/nimbuslab` |
| Architecture diagram | upload `docs/architecture.png` (or the PDF) |
| Cloud services used for each layer | see the block below |
| Test login for evaluators | `admin@abes.ac.in / Admin@12345` (platform admin) and `cse@abes.ac.in / Tenant@12345` (tenant, to show isolation) |

**Cloud services used for each layer** — paste this:

> Frontend: React 19 / Next.js App Router, hosted on Vercel Hobby (PaaS) and served from its global CDN.
> Backend: Next.js route handlers running as Vercel Serverless Functions (PaaS / FaaS) on the same domain, so there is no CORS and no sleeping free-tier service.
> Database: Neon PostgreSQL free tier (PaaS, database as a service), connected through the pooled pgbouncer endpoint. It holds all state — hosts, VMs, the append-only event log, tenants and users.
> Object storage: not used; Problem 1 stores no files.
> Source control and CI/CD: GitHub public repository (SaaS); each push triggers a Vercel build, and the commit SHA it injects is what /health reports.
> No card was entered on any platform and no paid plan was started.

---

## Step 5 — After submitting

- **Do not push and do not redeploy.** The commit reported by `/health` must be from before the deadline.
- **Open the app once a day for seven days.** Neon scales to zero after five minutes idle and pauses a free project after about a week of no activity. One page load a day keeps it awake. Loading `/health` alone is not enough — it deliberately does not touch the database — so open the console and sign in.
- Before the viva, run through `docs/VIVA.md`.

---

## If something goes wrong

| Symptom | Cause | Fix |
|---|---|---|
| Build fails on `pg` | — | `serverExternalPackages: ['pg']` is already set in `next.config.mjs`; make sure that file was committed |
| `/health` returns `"ROLL_NO not set"` | Variable missing on Vercel | Add `ROLL_NO`, then redeploy |
| `/health` shows `commit: "local-dev"` | Running locally, or deployed outside Vercel | Expected locally; on Vercel it is filled automatically |
| Console shows "Something went wrong on the server" | Bad or missing `DATABASE_URL` | Check it is the **pooled** string; look at Vercel → Deployments → Functions logs |
| Login always fails | `JWT_SECRET` differs between build and runtime, or the database was re-seeded | Re-run `npm run db:setup`, confirm the variable is identical in Vercel |
| Everything is empty after deploying | Schema was never loaded into **this** database | Run `npm run db:setup` locally against the same `DATABASE_URL` |
| Neon asks for a card | You clicked an upgrade | Stay on the Free plan; nothing in this project needs more |
