# NimbusLab

## 1. Project overview

| | |
|---|---|
| **Project name** | NimbusLab |
| **Student** | Ojasvi Yadav |
| **University roll number** | 2500320100788 |
| **Course** | Fundamental Cloud Computing (25VA302), 2nd year |
| **Problem chosen** | Problem 1 — NimbusLab, a mini IaaS console |

**Summary (15 words):** Places tenant VMs on a simulated host pool, runs their lifecycle, and bills from events.

NimbusLab behaves like a small IaaS provider that the ABES computer centre could use to hand out lab VMs. Tenants request virtual machines; a scheduler places them on a pool of four simulated physical hosts; an admin migrates them and re-packs the pool; and every tenant is billed for exactly the time their VMs ran. The hosts and VMs are simulated as rows in a database — the console itself is really deployed on the cloud.

---

## 2. System parameters

Every value fixed by page 1 of the problem statement lives in **one file**: [`config/system-parameters.js`](config/system-parameters.js). No other file hard-codes any of them, so changing a number there changes the behaviour of the whole application.

| Parameter | Value | Name in the config file |
|---|---|---|
| Physical hosts | 4 | `HOST_COUNT` |
| Cores per host | 16 | `CORES_PER_HOST` |
| RAM per host | 32 GB | `RAM_GB_PER_HOST` |
| CPU overcommit | 1.5 | `CPU_OVERCOMMIT_RATIO` |
| RAM overcommit | none (1.0) | `RAM_OVERCOMMIT_RATIO` |
| Schedulable vCPU per host | 24 (derived: 16 × 1.5) | `VIRTUAL_VCPU_PER_HOST` |
| Schedulable RAM per host | 32 GB (derived) | `VIRTUAL_RAM_GB_PER_HOST` |
| Default placement policy | Best-Fit, admin can switch to First-Fit | `DEFAULT_PLACEMENT_POLICY` |
| Billing — CPU | ₹3 per vCPU-hour | `RATE_PER_VCPU_HOUR` |
| Billing — RAM | ₹0.50 per GB-hour | `RATE_PER_GB_RAM_HOUR` |

The 24 vCPU figure is **derived**, not stored. Host rows hold only the physical numbers, and the virtual capacity is computed at read time in `lib/capacity.js`. That is why changing the overcommit ratio takes effect everywhere at once with no database migration.

The live values are readable without signing in at **`GET /api/parameters`**.

Supporting constants also set in the same file: energy assumptions for the consolidation feature (`HOST_POWER_IDLE_W`, `ELECTRICITY_RATE_PER_KWH`), auto-scaling defaults, and the heatmap window.

---

## 3. Technical architecture

![Architecture](docs/architecture.png) — also available as [PDF](docs/architecture.pdf).

### Where each layer runs, and its service model

| Layer | What runs there | Platform | Service model | Why this model |
|---|---|---|---|---|
| **Frontend** | React 19 pages (Next.js App Router), plain CSS | **Vercel** global CDN | **PaaS** | I supply source code; Vercel builds it, distributes the assets and runs the edge network. I never touch a server or an OS, which rules out IaaS; it is not a finished application I merely subscribe to, which rules out SaaS. |
| **Backend** | Next.js route handlers, one serverless function per route | **Vercel** Functions | **PaaS** (specifically FaaS) | Same reasoning, one step further: there is not even a long-running process of mine. Vercel creates an instance when a request arrives and destroys it afterwards. |
| **Database** | PostgreSQL 16 — all application state | **Neon** | **PaaS** (database as a service) | I get a database endpoint and a schema I control. Neon runs the engine, the storage, the backups and the patching. If I had installed Postgres on a VM I had rented, *that* would be IaaS. |
| **Object storage** | *not used* | — | — | Problem 1 stores no files. The brief lists object storage as "not needed" for this problem, so adding it would be architecture for its own sake. |
| **Source control + CI** | Public Git repository; every push builds and deploys | **GitHub** | **SaaS** | I use the finished product over the web and configure nothing beneath it. |
| **The simulated host pool** | 4 hosts, VMs, migration, billing | rows in Neon Postgres | models **IaaS** | This is the layer the console *presents to its own tenants*. A tenant of NimbusLab gets a machine with a size and an OS image and is billed per hour — the IaaS experience — while NimbusLab keeps the hypervisor, the scheduler and the pool. |

### Deployment model

**Public cloud, multi-tenant.** The application runs on shared public-cloud platforms (Vercel, Neon), and one deployment serves every tenant; isolation is logical, enforced in software, not physical.

The pool *inside* the application models a **private cloud**: four hosts owned by one institution, serving only its own departments and clubs. A real ABES deployment would most likely be **hybrid** — a private pool on campus for lab VMs that must stay on-premise, bursting into a public provider at exam time.

### Why one deployment instead of a separate frontend and backend

The frontend and the API ship as one Next.js application on one domain. This is the part of the architecture I would defend hardest:

- **No CORS.** Same origin, so the session cookie just works, and there is no preflight to misconfigure.
- **No cold-start cliff.** A free Render web service sleeps after 15 minutes idle and takes about a minute to wake. The marking scheme caps a dead link at 40/100, and an evaluator opening `/health` on a sleeping service may well see a timeout. Vercel functions do not sleep in that way.
- **One place to configure.** One set of environment variables, one build, one URL to keep alive.

`GET /health` deliberately touches **nothing** — no database, no session. A health check that queries the database reports the database, not the service, and would fail while Neon is waking from its scale-to-zero idle state.

### Statelessness

Nothing of consequence lives in server memory or on a server's disk:

- The session is a **JWT in an httpOnly cookie**, verified on each request — any function instance can serve any request.
- The placement policy is a **row in the `settings` table**, not a module variable, because a module variable would apply to one warm instance and not to the next request.
- Bills and the heatmap are **computed on demand** from the event log, never cached.

A redeploy, a cold start, or four instances running at once all behave identically.

### Correctness under concurrency

Placement, restart, migration and auto-scaling all read the pool's free capacity and then write a change based on it. Each runs inside a **database transaction**, and the VM row is taken with `SELECT ... FOR UPDATE`. Without that, two requests arriving together could both see the last free slot on a host and both take it, overcommitting RAM — which the problem statement forbids. The event row is written by the same transaction as the state change, so the log can never disagree with the database, and therefore the bill can never disagree with what actually happened.

---

## 4. Proof of zero cost

| Service | Plan | What it is used for | Relevant free-tier limit |
|---|---|---|---|
| **Vercel** | Hobby (free) | Frontend hosting + serverless API | ~100 GB bandwidth, 100 GB-hours of function execution, 100,000 invocations a month. Over the limit the project pauses; it is never billed. |
| **Neon** | Free | PostgreSQL database | 1 GB storage, 100 compute-hours a month, no expiry. Scales to zero after 5 minutes idle, so the first query after a pause is slower. |
| **GitHub** | Free | Public repository and build trigger | Unlimited public repositories. |

**No credit or debit card was entered on any platform, and no paid plan, trial or pay-as-you-go upgrade was started at any point.** Every account was created with a college email.

Render's free PostgreSQL was deliberately **not** used: it is deleted after 30 days, and the brief warns against it. Railway, AWS, Google Cloud and DigitalOcean were not used at all, because they require a card.

The current usage is far inside every limit: the database holds a few dozen rows, and the whole dataset is well under a megabyte.

---

## 5. Scaling to 800 users

Suppose all 800 students open the console in the same minute.

### What fails first: the function invocation count — and it is my own design that causes it

The dashboard, billing and event pages each refresh on a timer (10–15 seconds). At 800 concurrent users that is roughly **80–100 API calls a second**, or about **7 million invocations a day** against a Hobby limit of **100,000 a month**. The project would pause within minutes. This is the honest first failure, and it is not a platform shortcoming — polling is simply the wrong pattern at that scale.

**The fix, in order of effort:**
1. Drop the polling and refresh only after the user acts, with a manual Refresh button for the rest. This alone takes the figure down by two orders of magnitude.
2. Push changes instead of pulling them — Server-Sent Events from one endpoint, so an idle user costs one open connection rather than six calls a minute.
3. Put a short `s-maxage` cache on `GET /api/hosts`. Eight hundred users looking at the same pool do not need 800 separate computations of the same four rows.

### What fails second: the database

Neon's free tier gives a small compute allowance, and every page view runs an aggregate over `vms` grouped by host. Under real load:

- **Connections** go first. Each serverless instance opens its own pool, and hundreds of instances would exhaust the limit. This is already mitigated — the app connects through **Neon's pooled (pgbouncer) endpoint** with `max: 3` per instance, which multiplexes many client connections onto a few real backends.
- **Compute-hours** go next: 100 a month is about 3.3 hours of active database a day.

**The fix:** cache the host summary; add a covering index on `vms (host_id, state)` (already present); move billing to a nightly rollup table instead of replaying the whole log on every page view, keeping the log as the authority but not the hot path.

### What fails third: write contention

Placement is serialised on purpose — a transaction reads pool capacity and then writes. Hundreds of simultaneous VM creations would queue behind each other. The correct fix is not to remove the lock, which would let the pool be overcommitted, but to narrow it: lock the *candidate host row* rather than reading the whole pool, so placements on different hosts proceed in parallel.

### How elasticity handles this

This is exactly what the serverless model is for. Vercel creates more function instances as requests arrive and destroys them afterwards, with no action from me — the compute tier is elastic, and at 800 users the frontend and API would simply scale out. **The database is the part that does not scale that way**, which is the real lesson: in a three-tier application the stateless tiers are elastic almost for free, and the stateful one is where capacity planning actually happens.

The application also *demonstrates* the idea rather than only describing it: an auto-scaling group inside NimbusLab adds a VM when its average CPU crosses a threshold and removes one when load falls — and refuses, with a clear message, when the fixed pool has no room left. That refusal is the honest limit of elasticity on a private pool, and the reason public cloud exists.

---

## 6. Setup and API

### Run it locally

```bash
git clone https://github.com/ojasvi0368/nimbuslab.git
cd nimbuslab
npm install

cp .env.example .env.local     # then fill in the values below
npm run db:setup               # creates the schema and loads demo data
npm run dev                    # http://localhost:3000
```

`npm run db:setup` is safe to run again at any time; it drops and recreates its own tables, so a demo always starts from the same known state.

### Environment variables (names from `.env.example`)

| Name | Required | What it is |
|---|---|---|
| `DATABASE_URL` | yes | Neon Postgres connection string. Use the **pooled** one — the host contains `-pooler`. |
| `JWT_SECRET` | yes | Long random string that signs the session cookie. Generate with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`. |
| `ROLL_NO` | yes | Printed by `GET /health`. |
| `SEED_ADMIN_PASSWORD` | no | Password for the seeded admin. Defaults to `Admin@12345`. |
| `SEED_TENANT_PASSWORD` | no | Password for the seeded tenant users. Defaults to `Tenant@12345`. |

`VERCEL_GIT_COMMIT_SHA` is injected by Vercel at build time and is what `/health` reports as `commit`. Nothing needs to be set for it.

**No secret is in the repository.** `.env.local` is git-ignored; `.env.example` lists names with empty values.

### Test logins

| Email | Password | Role |
|---|---|---|
| `admin@abes.ac.in` | `Admin@12345` | Platform admin — sees every tenant, can migrate, change policy, consolidate |
| `cse@abes.ac.in` | `Tenant@12345` | Tenant: CSE Department |
| `robotics@abes.ac.in` | `Tenant@12345` | Tenant: Robotics Club |
| `coding@abes.ac.in` | `Tenant@12345` | Tenant: Coding Club |

Signing in as a tenant and then as the admin is the quickest way to see tenant isolation.

### API

All endpoints return JSON. Errors are `{ "error": "a sentence you can act on" }` with a meaningful status code. Authentication is a JWT in an httpOnly cookie, set by the login endpoint.

**Health and configuration** (no authentication)

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/health` | `{ roll_no, problem, commit }`. Touches no database. |
| `GET` | `/api/health` | Identical payload, for callers that expect everything under `/api`. |
| `GET` | `/api/parameters` | The contents of `config/system-parameters.js`. |

**Authentication**

| Method | Path | Body | Purpose |
|---|---|---|---|
| `POST` | `/api/auth/login` | `{ email, password }` | Sign in, set the session cookie |
| `POST` | `/api/auth/logout` | — | Clear the cookie |
| `GET` | `/api/auth/me` | — | Current user, or `{ user: null }` |

**Hosts**

| Method | Path | Body | Purpose |
|---|---|---|---|
| `GET` | `/api/hosts` | — | Every host: physical capacity, virtual capacity after overcommit, used and free, plus pool totals and the active policy |
| `POST` | `/api/hosts/{id}/power` | `{ on: boolean }` | Admin. Power a host on or off. Refused with 409 if it still has running VMs. |

**Virtual machines**

| Method | Path | Body | Purpose |
|---|---|---|---|
| `GET` | `/api/vms` | — | VMs visible to the caller (a tenant sees only their own) |
| `GET` | `/api/vms/{id}` | — | One VM |
| `POST` | `/api/vms` | `{ name, vcpu, ramGb, imageId, tenantId? }` | Create and place. `tenantId` is required for an admin and ignored for a tenant. `201` on success; `409` with the exact reason if nothing fits. |
| `PATCH` | `/api/vms/{id}` | `{ action: "start" \| "stop" \| "terminate" \| "migrate", targetHostId? }` | The whole lifecycle. `migrate` is admin-only. |

**Tenants and billing**

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/tenants` | Tenants visible to the caller, with their resource usage |
| `GET` | `/api/tenants/{id}/bill?from=&to=` | The bill, replayed from the event log. `403` if you ask for a tenant that is not yours. |

**Catalogue, events, settings**

| Method | Path | Body | Purpose |
|---|---|---|---|
| `GET` | `/api/images` | — | OS image catalogue (5 images) |
| `GET` | `/api/events?limit=` | — | Event log, newest first |
| `GET` | `/api/settings` | — | Active placement policy |
| `PATCH` | `/api/settings` | `{ placementPolicy }` | Admin. Switch between `BEST_FIT` and `FIRST_FIT`. |

**Bonus features**

| Method | Path | Body | Purpose |
|---|---|---|---|
| `POST` | `/api/admin/consolidate` | `{ dryRun?: boolean }` | Admin. Re-pack VMs onto fewer hosts, power off the empty ones, report energy saved. |
| `GET` | `/api/admin/heatmap?hours=` | — | Host utilisation over time, reconstructed from the event log |
| `GET` | `/api/scaling` | — | Auto-scaling groups |
| `POST` | `/api/scaling` | `{ name, imageId, templateVcpu, templateRamGb, scaleOutCpuPct, scaleInCpuPct, minSize, maxSize }` | Create a group |
| `POST` | `/api/scaling/{id}/evaluate` | — | Take one scaling decision and explain it |
| `POST` | `/api/load` | `{ percent, spread? }` | Set a simulated CPU figure on running VMs |
| `POST` | `/api/parse-request` | `{ text }` | Turn a sentence into a suggested VM size and image |

### Example

```bash
# Sign in and keep the cookie
curl -c jar.txt -X POST https://<app>.vercel.app/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"cse@abes.ac.in","password":"Tenant@12345"}'

# Ask for a VM
curl -b jar.txt -X POST https://<app>.vercel.app/api/vms \
  -H 'Content-Type: application/json' \
  -d '{"name":"python-lab-02","vcpu":4,"ramGb":8,"imageId":1}'

# -> 201 { "placedOn": { "name": "nimbus-h2" }, "policy": "BEST_FIT", ... }
# -> 409 { "error": "No host has 8 GB free RAM (most free on any host: 6 GB)." }
```

### Must-have features and where they live

| Feature from page 1 | Where |
|---|---|
| Host dashboard with physical, virtual and live capacity | `app/console/page.js`, `lib/capacity.js` |
| Create VM with image catalogue, placed by policy, refused with the exact reason | `lib/vm-service.js`, `lib/placement.js` |
| Lifecycle: Running / Stopped / Terminated; stopped frees CPU and RAM but keeps its host | `lib/vm-service.js` |
| Restart onto a full host migrates automatically, or is refused with a reason | `startVm()` in `lib/vm-service.js` |
| Live migration, admin only, only if the target has room, logged | `migrateVm()` in `lib/vm-service.js` |
| Tenant isolation | `assertTenantAccess()` / `tenantScope()` in `lib/auth.js` |
| Metering and billing from the event log | `lib/billing.js` |
| Persistent state in a cloud database | `scripts/schema.sql`, Neon |
| REST API | `app/api/**` |

### Bonus features

1. **Consolidation** — re-packs running VMs onto as few hosts as possible (best-fit-decreasing), powers off the hosts left empty, and reports the kWh and rupees saved. Preview first, then apply. `lib/consolidation.js`
2. **Auto-scaling groups** — a VM template plus CPU thresholds; one scaling step per evaluation; refuses clearly when the pool is full. `lib/autoscale.js`
3. **Utilisation heatmap** — 24 hours of per-host load, reconstructed by replaying the event log rather than by sampling into an extra table. `lib/heatmap.js`
4. **Plain-English VM request** — "a Linux machine for a Python lab of 40 students" fills the create form. **Rule-based, not an AI service** (`lib/nl-request.js`): no API key, no quota, no network call, and the same answer every time.

### Tests

```bash
npm run db:setup
npm run build && npm start      # in one terminal
node scripts/e2e-test.mjs       # in another
```

99 checks covering overcommit arithmetic, best-fit and first-fit placement, rejection messages, tenant isolation (including the URL-tampering attack), the full lifecycle, automatic migration on restart, live migration, consolidation, auto-scaling, the heatmap, and billing recomputed independently from the rate card.

---

## 7. Important links

| | |
|---|---|
| | **Live demo** | https://nimbuslab-mu.vercel.app |
| **Health endpoint** | https://nimbuslab-mu.vercel.app/health |
| **GitHub repository** | https://github.com/ojasvi0368/nimbuslab |
| **Demo video** 
| **Architecture diagram** | [`docs/architecture.png`](docs/architecture.png) · [`docs/architecture.pdf`](docs/architecture.pdf) |

---


## 8. Declaration

This project was built within the 48 hours of the hackathon, on free plans only,
with no card entered at any point.

**AI tools used, and what for:**

I used Claude (Anthropic) as a coding assistant throughout this project:

- Discussing architecture trade-offs — in particular the decision to run the
  frontend and API as one Next.js deployment on Vercel instead of splitting them
  across Vercel and Render, since a free Render service sleeps after 15 minutes.
- Generating and iterating on the implementation: the overcommit and capacity
  maths, the best-fit / first-fit scheduler, the VM lifecycle and migration
  logic, the event-log billing engine, and the console pages.
- Writing the end-to-end test script and independently recomputing the billing
  figures to verify them.
- Drafting this README, the architecture diagram and the deployment notes.

I set up the Neon database, the GitHub repository and the Vercel deployment,
configured the environment, debugged the deployment, verified the application
end to end, and recorded the demo video. I have reviewed the code in this
repository and I understand how each part works.

**AI tools used, and what for:**

> *(Replace this block with your own honest account before submitting. The form requires it and the marking scheme allows AI use when it is declared.)*
>
> I used Claude (Anthropic) while building this project. Specifically, I used it for: *<list what you actually used it for — for example: discussing the architecture and why a single Vercel deployment is safer than a separate Render backend; generating and then reviewing the scheduler, billing and heatmap code; writing the end-to-end test script; drafting this README and the architecture diagram>*. I reviewed everything that went into the repository, I understand how each part works, and I made my own changes on top of it.

No other person contributed code to this repository.
