# Demo video script — 2 to 3 minutes

Record the **deployed** site, not localhost. Have two browser windows ready before you press record: a normal one signed in as the tenant, and an incognito one for the admin, so you never waste time signing in and out on camera.

Record at 1920×1080, screen only. Your face is not needed. Speak over it — a silent video scores badly on "a clear 2 to 3 minute video".

**Before recording:** run `npm run db:setup` against the production database so the pool starts clean and the bills have history. Then reload the site once so Neon is awake.

---

## 0:00 – 0:15 · What it is

> "NimbusLab, Problem 1, roll number 2500320100788. It is a mini IaaS console: tenants request virtual machines, a scheduler places them on a pool of four simulated hosts, and each tenant is billed for the time their machines actually ran."

**Show:** the host dashboard, signed in as admin.

---

## 0:15 – 0:35 · Deployment and /health

> "It is one Next.js deployment on Vercel with Neon Postgres behind it. Here is the health endpoint — roll number, problem one, and the commit Vercel built from."

**Show:** open `/health` in a tab. Let the JSON sit on screen for two full seconds. Then open the GitHub repo in another tab and show the latest commit hash matching.

*This is 15 of the 100 marks. Do not rush it.*

---

## 0:35 – 0:55 · Virtualization and the pool

> "Four hosts, 16 physical cores and 32 GB each. CPU is overcommitted one and a half times, so the scheduler hands out 24 vCPU per host — that is the hypervisor's doing. RAM is never overcommitted, so it stays at 32. Both numbers come from one config file."

**Show:** a host card, pointing at the "Physical 16 cores · 32 GB → virtual 24 vCPU · 32 GB" line and the capacity bars.

---

## 0:55 – 1:20 · On-demand self-service and placement

> "A tenant asks for a machine and gets it without raising a ticket. Best-fit put it on this host because that host will have the least room left afterwards."

**Show:** create a VM (4 vCPU, 8 GB). Point at the host named in the green message, then at that host's bars moving.

> "And if nothing fits, the request is refused with the exact reason, not queued."

**Show:** immediately request something that cannot fit — 24 vCPU and 32 GB — and read the rejection message aloud.

---

## 1:20 – 1:40 · Lifecycle and migration

> "Stopping a VM releases its CPU and memory but it stays on its host."

**Show:** stop a VM, switch to Hosts, point at the bars dropping and the stopped count.

> "An admin can live-migrate a running VM to another host — it never stops, so its billing period is not interrupted."

**Show:** migrate a running VM; read the confirmation message.

---

## 1:40 – 2:00 · Multi-tenancy

> "Tenants are isolated. Signed in as the CSE Department I see only their machines and their bill."

**Show:** switch to the tenant window — the VM list is shorter.

> "And changing the tenant id in the URL does not work: it is enforced on the server, not in the interface."

**Show:** edit the URL to another tenant's bill → the 403 error.

---

## 2:00 – 2:25 · Measured service and billing

> "Billing is metered from the event log. Every start and stop is a row, and the bill pairs them into running periods — three rupees per vCPU-hour and fifty paise per GB-hour. This machine ran twice, so it has two periods, and that is exactly how the figure was reached. It is never time since the VM was created."

**Show:** the Billing page; expand the "2 running periods" row on `python-lab-01`.

---

## 2:25 – 2:50 · Elasticity and a bonus feature

Pick **one**, not both — there is not time.

**Option A — auto-scaling (best for the elasticity mark):**
> "Load goes up, the group adds a machine from its template; load falls, it removes one."

**Show:** Auto-scaling → slider to 90% → Apply → Evaluate → scale out appears in the decisions table.

**Option B — consolidation (best visual payoff):**
> "Consolidation re-packs the running VMs onto fewer hosts and powers off the empty ones — about 86 kWh a month saved. That is the economic point of virtualization."

**Show:** Admin → Preview plan → Consolidate now → hosts flip to "powered off".

---

## 2:50 – 3:00 · Close

> "All of it on free tiers — Vercel Hobby, Neon Free, a public GitHub repo. No card was entered anywhere. Thank you."

**Show:** the host dashboard again, or the heatmap.

---

## Checklist before you upload

- [ ] Length is between 2:00 and 3:00. Over three minutes may be cut off.
- [ ] `/health` is clearly readable on screen.
- [ ] You said your roll number out loud in the first fifteen seconds.
- [ ] Tenant isolation is shown, including the 403.
- [ ] Billing periods were expanded, not just the total.
- [ ] No password is readable on screen except the demo ones, which are published anyway.
- [ ] Uploaded as **unlisted** on YouTube, or on Drive with "Anyone with the link can view".
- [ ] **Open the link in a private window to confirm it plays.** A video the evaluator cannot open scores zero for the video.
