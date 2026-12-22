-- ===========================================================================
-- NimbusLab - database schema
--
-- Every row of application state lives here, in a managed cloud Postgres
-- (Neon). The API servers keep nothing in memory and nothing on local disk,
-- so a redeploy or a cold start loses no data. That is what makes the
-- application stateless, which is what a serverless/PaaS host requires.
-- ===========================================================================

DROP TABLE IF EXISTS scaling_group_members CASCADE;
DROP TABLE IF EXISTS scaling_groups CASCADE;
DROP TABLE IF EXISTS events CASCADE;
DROP TABLE IF EXISTS vms CASCADE;
DROP TABLE IF EXISTS images CASCADE;
DROP TABLE IF EXISTS hosts CASCADE;
DROP TABLE IF EXISTS users CASCADE;
DROP TABLE IF EXISTS tenants CASCADE;
DROP TABLE IF EXISTS settings CASCADE;

-- ---------------------------------------------------------------------------
-- Tenants. The unit of multi-tenancy: a club, a department or a lab batch.
-- Every VM, every bill and every event belongs to exactly one tenant.
-- ---------------------------------------------------------------------------
CREATE TABLE tenants (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Users. A user is either the platform admin (tenant_id IS NULL, sees the
-- whole pool) or a member of exactly one tenant (sees only that tenant).
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  id             SERIAL PRIMARY KEY,
  email          TEXT NOT NULL UNIQUE,
  password_hash  TEXT NOT NULL,
  role           TEXT NOT NULL CHECK (role IN ('ADMIN', 'TENANT')),
  tenant_id      INTEGER REFERENCES tenants(id) ON DELETE CASCADE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- An admin must not belong to a tenant; a tenant user must.
  CONSTRAINT role_tenant_consistency CHECK (
    (role = 'ADMIN'  AND tenant_id IS NULL) OR
    (role = 'TENANT' AND tenant_id IS NOT NULL)
  )
);

-- ---------------------------------------------------------------------------
-- Hosts. The simulated physical servers that form the resource pool.
-- Only the physical numbers are stored; the virtual capacity is derived from
-- the overcommit ratio in config/system-parameters.js at read time, so that
-- changing the ratio changes every host at once with no data migration.
-- ---------------------------------------------------------------------------
CREATE TABLE hosts (
  id              SERIAL PRIMARY KEY,
  name            TEXT NOT NULL UNIQUE,
  physical_cores  INTEGER NOT NULL,
  physical_ram_gb INTEGER NOT NULL,
  powered_on      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- OS image catalogue. At least four, per the problem statement.
-- ---------------------------------------------------------------------------
CREATE TABLE images (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  os_family   TEXT NOT NULL,
  min_ram_gb  INTEGER NOT NULL DEFAULT 1,
  description TEXT NOT NULL DEFAULT ''
);

-- ---------------------------------------------------------------------------
-- Virtual machines.
--
-- state RUNNING    - consuming vCPU and RAM on its host
-- state STOPPED    - still assigned to its host, but consuming nothing
-- state TERMINATED - gone; kept as a row so its bill history survives
--
-- cpu_util_percent is a simulated utilisation figure. A real console would
-- read this from the hypervisor's metrics agent; here it is set by the load
-- simulator and is what the auto-scaling groups react to.
-- ---------------------------------------------------------------------------
CREATE TABLE vms (
  id                SERIAL PRIMARY KEY,
  name              TEXT NOT NULL,
  tenant_id         INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  host_id           INTEGER REFERENCES hosts(id) ON DELETE SET NULL,
  image_id          INTEGER NOT NULL REFERENCES images(id),
  vcpu              INTEGER NOT NULL CHECK (vcpu > 0),
  ram_gb            INTEGER NOT NULL CHECK (ram_gb > 0),
  state             TEXT NOT NULL CHECK (state IN ('RUNNING', 'STOPPED', 'TERMINATED')),
  cpu_util_percent  INTEGER NOT NULL DEFAULT 0,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- A VM name is unique inside a tenant, not across the whole platform:
  -- two tenants may each have a VM called "web-01" without colliding.
  UNIQUE (tenant_id, name)
);

CREATE INDEX vms_tenant_idx ON vms (tenant_id);
CREATE INDEX vms_host_state_idx ON vms (host_id, state);

-- ---------------------------------------------------------------------------
-- Event log. The append-only record of everything that ever happened.
--
-- This table is the billing source of truth. A bill is produced by replaying
-- VM_STARTED / VM_STOPPED / VM_TERMINATED pairs out of this log, never by
-- looking at how long ago a VM row was created. The same log is replayed to
-- reconstruct past host utilisation for the heatmap.
--
-- Nothing in this table is ever updated or deleted.
-- ---------------------------------------------------------------------------
CREATE TABLE events (
  id         BIGSERIAL PRIMARY KEY,
  type       TEXT NOT NULL,
  tenant_id  INTEGER REFERENCES tenants(id) ON DELETE CASCADE,
  vm_id      INTEGER REFERENCES vms(id) ON DELETE CASCADE,
  host_id    INTEGER REFERENCES hosts(id) ON DELETE SET NULL,
  actor      TEXT NOT NULL DEFAULT 'system',
  detail     JSONB NOT NULL DEFAULT '{}'::jsonb,
  at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX events_vm_at_idx ON events (vm_id, at);
CREATE INDEX events_tenant_at_idx ON events (tenant_id, at DESC);
CREATE INDEX events_at_idx ON events (at);

-- ---------------------------------------------------------------------------
-- Auto-scaling groups (bonus feature).
-- A group owns a VM template and grows or shrinks the number of running VMs
-- built from that template as the group's average CPU crosses its thresholds.
-- ---------------------------------------------------------------------------
CREATE TABLE scaling_groups (
  id                  SERIAL PRIMARY KEY,
  name                TEXT NOT NULL,
  tenant_id           INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  image_id            INTEGER NOT NULL REFERENCES images(id),
  template_vcpu       INTEGER NOT NULL CHECK (template_vcpu > 0),
  template_ram_gb     INTEGER NOT NULL CHECK (template_ram_gb > 0),
  scale_out_cpu_pct   INTEGER NOT NULL,
  scale_in_cpu_pct    INTEGER NOT NULL,
  min_size            INTEGER NOT NULL,
  max_size            INTEGER NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name),
  CONSTRAINT sane_bounds CHECK (min_size >= 0 AND max_size >= min_size),
  CONSTRAINT sane_thresholds CHECK (scale_in_cpu_pct < scale_out_cpu_pct)
);

-- Which VMs currently belong to which group.
CREATE TABLE scaling_group_members (
  group_id  INTEGER NOT NULL REFERENCES scaling_groups(id) ON DELETE CASCADE,
  vm_id     INTEGER NOT NULL REFERENCES vms(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, vm_id)
);

-- ---------------------------------------------------------------------------
-- Runtime settings an admin can change without a redeploy.
-- Currently holds the active placement policy (BEST_FIT or FIRST_FIT).
-- ---------------------------------------------------------------------------
CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
