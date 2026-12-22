# Viva preparation

Three minutes. The evaluator picks a file or a feature, asks how the app copes with 800 users, and then asks you to make one small live change and redeploy while they watch.

Read this once properly, then open the four files in the first section and read them top to bottom. If you can explain those four, you can explain the project.

---

## The one-minute version

> NimbusLab is a mini IaaS console. Four simulated hosts, 16 cores and 32 GB each. CPU is overcommitted 1.5 times so the scheduler hands out 24 vCPU per host; RAM is never overcommitted. A tenant asks for a VM, a best-fit scheduler picks the host that will have the least room left afterwards, and if nothing fits the request is refused with the exact shortfall. Every state change is written to an append-only event log, and the bill is produced by replaying that log — start and stop times of each Running period, not time since the VM was created. It is one Next.js app on Vercel with Neon Postgres behind it.

---

## The four files to know cold

### 1. `config/system-parameters.js`
Every number from page 1, and nothing else hard-codes them.

**Why 24 is derived, not stored:** host rows hold only physical cores. `VIRTUAL_VCPU_PER_HOST = floor(16 × 1.5)` is computed here, and `lib/capacity.js` applies it per host at read time. Change the ratio, and every host changes at once with no database migration. *This is the file to use for the live change.*

### 2. `lib/placement.js`
The scheduler.

- **First-fit:** sort hosts by id, take the first with room. Cheap, predictable, fragments the pool.
- **Best-fit:** of the hosts with room, take the one with least left over afterwards.
- **Why `bestFitScore` divides:** a host has two dimensions, 24 vCPU and 32 GB. Subtracting raw numbers would let RAM dominate just because its numbers are bigger. Each dimension is turned into a *fraction of that host's capacity* before being added, so they carry equal weight. Lowest score wins; ties break on host id so the result is reproducible.
- **`explainRejection`** works out which dimension actually fell short and reports the most free on any host. If each dimension fits somewhere but no single host has both, it says the pool is fragmented and suggests Consolidate.

### 3. `lib/vm-service.js`
The lifecycle, and the three things worth pointing at:

- **Every transition is a transaction** that reads capacity and then writes. Without that, two simultaneous requests could both see the last free slot and both take it, overcommitting RAM — which the brief forbids.
- **`SELECT ... FOR UPDATE`** in `lockVm` makes a second transaction touching the same VM wait. That is what stops a double-click opening two billing periods.
- **`startVm` is the interesting one.** While the VM was stopped its resources were released, so somebody else may have taken them. If its own host no longer fits, the code finds another host by the active policy and migrates automatically; only if the whole pool is full does it refuse, and it says why.

### 4. `lib/billing.js`
`buildRunningPeriods` walks a VM's events in time order, pairs each `VM_STARTED` with the `VM_STOPPED` or `VM_TERMINATED` after it, and charges `hours × (vCPU × 3 + GB × 0.5)`. A still-running VM has an open period charged up to now.

**The line to say out loud:** "It never looks at `created_at` for money. A VM created three days ago but run for twenty minutes owes twenty minutes."

---

## Questions you will probably get

**What is overcommit, and why is RAM not overcommitted?**
CPU is time-shared — VMs rarely all burn CPU at the same instant, so a hypervisor can promise more vCPU than there are cores and schedule between them. Memory cannot be time-shared that way: if a VM is promised 8 GB it must actually have 8 GB, or it swaps or gets killed. So the ratio applies to CPU only, and `RAM_OVERCOMMIT_RATIO = 1.0` is in the config file to make that rule visible rather than buried in the scheduler.

**Where is multi-tenancy enforced?**
`lib/auth.js` — `assertTenantAccess()` for a single resource and `tenantScope()` for a listing, which becomes a `WHERE` clause. A tenant's id comes from their signed session, never from a query parameter, so there is no parameter to tamper with. Hiding links in the UI is only cosmetic; every endpoint checks again on the server. There is a test for exactly the attack of changing the id in the URL — it returns 403.

**Why is a stopped VM still attached to its host?**
Because that is what a powered-off guest does: the disk image stays where it is, only CPU and RAM are released. `loadHostsWithUsage` only counts VMs in the `RUNNING` state, which is why stopping one moves the bars and the stopped count does not.

**Why an event log instead of a `total_cost` column?**
Three reasons. A running total can drift from reality and there is no way to audit it. The log answers questions nobody thought to record — the heatmap reconstructs past utilisation from it with no extra table. And because the event is written in the same transaction as the state change, the log can never disagree with the database.

**What is stateless about this and why does it matter?**
Nothing of consequence lives in server memory or on disk: the session is a JWT in an httpOnly cookie, the placement policy is a row in `settings`, bills are computed on demand. A serverless function may be created and destroyed between any two requests, so a value held in memory would apply to one warm instance and not to the next request. Statelessness is what lets the platform run four instances or none.

**Why Vercel and not Render?**
Render's free web service sleeps after 15 minutes and takes about a minute to wake. The marking scheme caps a dead link at 40/100. Keeping the API on Vercel as serverless functions on the same domain avoids that, and also removes CORS entirely. The brief lists Vercel serverless functions as an approved backend option.

**Why does `/health` not check the database?**
A health check that queries the database reports the database. Neon scales to zero after five minutes idle, so a database-touching health check would be slow or failing exactly when an evaluator first opens it. It answers from environment variables alone.

**Where does the commit in `/health` come from?**
`VERCEL_GIT_COMMIT_SHA`, injected by Vercel at build time from the commit it actually built. It cannot be committed into the repository, because a file can never contain the hash of the commit that contains it. That is what makes the field proof.

**Is the AI feature really AI?**
No, and the code and the UI both say so. `lib/nl-request.js` is a rule-based parser: regular expressions for the workload type, the group size and any explicit numbers, then a clamp to what one host can hold. I chose that over a Hugging Face call deliberately — no API key, no quota, no network call in the request path, and the same answer every time, which means I can explain it line by line.

**How would you scale this to 800 users?**
See README section 5 — and give the honest answer: **the polling fails first.** Three pages refresh every 10–15 seconds, so 800 users is roughly 80–100 requests a second, about 7 million invocations a day against a Hobby limit of 100,000 a month. The fix is to stop polling: refresh on action, or push with Server-Sent Events, and cache `/api/hosts`. After that the database is next — connections (already mitigated by the pooled endpoint) and the 100 compute-hours. Vercel's function tier is elastic by itself; the database is the part that is not, and that is the real lesson.

**What would you do differently with more time?**
Replace polling with Server-Sent Events. Move billing to a nightly rollup so the log stays the authority but not the hot path. Narrow the placement lock to the candidate host row instead of reading the whole pool, so placements on different hosts run in parallel.

---

## The live change

Expect: *"change a parameter and redeploy while I watch."* Rehearse this once before the viva so it takes ninety seconds.

**Safest choice — the overcommit ratio.** It is one number, it visibly changes every host, and it demonstrates that the config file really is the single source.

1. Open `config/system-parameters.js`.
2. `export const CPU_OVERCOMMIT_RATIO = 1.5;` → change `1.5` to `2.0`.
3. Say what will happen *before* it does: "every host should go from 24 schedulable vCPU to 32, because the virtual capacity is derived from this ratio rather than stored on the host rows."
4. ```powershell
   git add config/system-parameters.js
   git commit -m "Raise CPU overcommit to 2.0"
   git push
   ```
5. Vercel rebuilds automatically, about 90 seconds. Watch the deployment go green.
6. Refresh the host dashboard: every host now reads 32 vCPU, the pool total is 128, and the percentages have dropped. `GET /api/parameters` shows the new value.
7. Put it back afterwards.

**Other one-line changes that work the same way:** `RATE_PER_VCPU_HOUR` from 3 to 4 (every bill changes, because bills are recomputed rather than stored — a good thing to point out), `DEFAULT_PLACEMENT_POLICY`, or `HEATMAP_HOURS` from 24 to 12.

**If the network is bad on the day:** make the change locally with `npm run dev` and show the same effect on `localhost`, then push so the commit exists. Say plainly that you are showing it locally because of the network — that is better than standing in silence waiting for a build.

---

## Demo path, if you are asked to show it instead

1. Sign in as `cse@abes.ac.in` — only CSE's VMs are visible.
2. Change the URL to another tenant's bill → 403.
3. Sign out, sign in as `admin@abes.ac.in` — the whole pool.
4. Create a VM; point at which host best-fit chose and why.
5. Ask for 24 vCPU and 32 GB until it is refused; read the rejection message out.
6. Stop a VM → the bars drop. Start it again → it comes back, or migrates if its host filled up.
7. Migrate a running VM; the billing period does not break.
8. Billing → expand a row → the running periods the figure was built from.
9. Admin → Consolidate (preview, then apply) → hosts power off, energy saved.
10. Admin → heatmap, reconstructed from the log.
