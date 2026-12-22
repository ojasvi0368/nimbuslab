/**
 * Create the schema and load demo data.
 *
 *   npm run db:setup
 *
 * Reads DATABASE_URL from .env.local (or the real environment). Safe to
 * run again: schema.sql drops its own tables first, so this always gives a
 * clean, known starting point. That matters for a demo - the numbers in
 * the video should be reproducible.
 *
 * The seeded VMs come with back-dated events, so bills and the utilisation
 * heatmap have real history the moment the app first loads instead of
 * being empty until somebody clicks about for an hour.
 */

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import pg from 'pg';
import bcrypt from 'bcryptjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

await loadEnvFile(join(root, '.env.local'));

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('DATABASE_URL is not set. Copy .env.example to .env.local and fill it in.');
  process.exit(1);
}

const isLocal = connectionString.includes('localhost') || connectionString.includes('127.0.0.1');
const client = new pg.Client({
  connectionString,
  ssl: isLocal ? false : { rejectUnauthorized: false },
});

const HOUR = 3_600_000;
const now = Date.now();
const ago = (hours) => new Date(now - hours * HOUR);

await client.connect();

try {
  console.log('Applying schema...');
  await client.query(await readFile(join(here, 'schema.sql'), 'utf8'));

  console.log('Seeding hosts...');
  const hosts = await insertMany(
    'INSERT INTO hosts (name, physical_cores, physical_ram_gb) VALUES ($1, $2, $3) RETURNING id, name',
    [
      ['nimbus-h1', 16, 32],
      ['nimbus-h2', 16, 32],
      ['nimbus-h3', 16, 32],
      ['nimbus-h4', 16, 32],
    ]
  );
  const host = byName(hosts);

  console.log('Seeding image catalogue...');
  const images = await insertMany(
    `INSERT INTO images (name, os_family, min_ram_gb, description)
     VALUES ($1, $2, $3, $4) RETURNING id, name`,
    [
      ['Ubuntu 22.04 LTS', 'Linux', 1, 'General-purpose Linux. The default for lab work.'],
      ['Debian 12', 'Linux', 1, 'Minimal, stable Linux for servers.'],
      ['CentOS Stream 9', 'Linux', 2, 'Enterprise-style Linux used in system administration labs.'],
      ['Windows Server 2022', 'Windows', 4, 'For .NET and Windows administration practicals.'],
      ['Alpine 3.19', 'Linux', 1, 'Very small image for container and microservice experiments.'],
    ]
  );
  const image = byName(images);

  console.log('Seeding tenants...');
  const tenants = await insertMany('INSERT INTO tenants (name) VALUES ($1) RETURNING id, name', [
    ['CSE Department'],
    ['Robotics Club'],
    ['Coding Club'],
  ]);
  const tenant = byName(tenants);

  console.log('Seeding users...');
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || 'Admin@12345';
  const tenantPassword = process.env.SEED_TENANT_PASSWORD || 'Tenant@12345';

  await client.query(
    `INSERT INTO users (email, password_hash, role, tenant_id) VALUES ($1, $2, 'ADMIN', NULL)`,
    ['admin@abes.ac.in', await bcrypt.hash(adminPassword, 10)]
  );

  const tenantLogins = [
    ['cse@abes.ac.in', 'CSE Department'],
    ['robotics@abes.ac.in', 'Robotics Club'],
    ['coding@abes.ac.in', 'Coding Club'],
  ];
  for (const [email, tenantName] of tenantLogins) {
    await client.query(
      `INSERT INTO users (email, password_hash, role, tenant_id) VALUES ($1, $2, 'TENANT', $3)`,
      [email, await bcrypt.hash(tenantPassword, 10), tenant(tenantName)]
    );
  }

  console.log('Setting default placement policy...');
  await client.query(`INSERT INTO settings (key, value) VALUES ('placement_policy', 'BEST_FIT')`);

  console.log('Seeding VMs with back-dated history...');

  // Each entry describes a VM and the story its event log tells.
  const plan = [
    {
      name: 'erp-api-01',
      tenant: 'CSE Department',
      image: 'Ubuntu 22.04 LTS',
      vcpu: 4,
      ramGb: 8,
      host: 'nimbus-h1',
      cpu: 42,
      // Running continuously for 30 hours.
      story: [{ type: 'VM_CREATED', at: 30 }, { type: 'VM_STARTED', at: 30 }],
      finalState: 'RUNNING',
    },
    {
      name: 'erp-db-01',
      tenant: 'CSE Department',
      image: 'Debian 12',
      vcpu: 4,
      ramGb: 16,
      host: 'nimbus-h1',
      cpu: 58,
      story: [{ type: 'VM_CREATED', at: 29 }, { type: 'VM_STARTED', at: 29 }],
      finalState: 'RUNNING',
    },
    {
      name: 'python-lab-01',
      tenant: 'CSE Department',
      image: 'Ubuntu 22.04 LTS',
      vcpu: 2,
      ramGb: 4,
      host: 'nimbus-h2',
      cpu: 0,
      // Ran for a class, then was stopped: two separate billable periods.
      story: [
        { type: 'VM_CREATED', at: 26 },
        { type: 'VM_STARTED', at: 26 },
        { type: 'VM_STOPPED', at: 22 },
        { type: 'VM_STARTED', at: 8 },
        { type: 'VM_STOPPED', at: 5 },
      ],
      finalState: 'STOPPED',
    },
    {
      name: 'ros-sim-01',
      tenant: 'Robotics Club',
      image: 'Ubuntu 22.04 LTS',
      vcpu: 8,
      ramGb: 16,
      host: 'nimbus-h3',
      cpu: 71,
      // Started on h2, live-migrated to h3 twelve hours ago.
      story: [
        { type: 'VM_CREATED', at: 24, host: 'nimbus-h2' },
        { type: 'VM_STARTED', at: 24, host: 'nimbus-h2' },
        { type: 'VM_MIGRATED', at: 12, host: 'nimbus-h3' },
      ],
      finalState: 'RUNNING',
    },
    {
      name: 'vision-train-01',
      tenant: 'Robotics Club',
      image: 'CentOS Stream 9',
      vcpu: 8,
      ramGb: 8,
      host: 'nimbus-h3',
      cpu: 83,
      story: [{ type: 'VM_CREATED', at: 10 }, { type: 'VM_STARTED', at: 10 }],
      finalState: 'RUNNING',
    },
    {
      name: 'judge-worker-01',
      tenant: 'Coding Club',
      image: 'Alpine 3.19',
      vcpu: 2,
      ramGb: 2,
      host: 'nimbus-h4',
      cpu: 35,
      story: [{ type: 'VM_CREATED', at: 18 }, { type: 'VM_STARTED', at: 18 }],
      finalState: 'RUNNING',
    },
    {
      name: 'contest-web-01',
      tenant: 'Coding Club',
      image: 'Ubuntu 22.04 LTS',
      vcpu: 2,
      ramGb: 4,
      host: 'nimbus-h4',
      cpu: 29,
      story: [{ type: 'VM_CREATED', at: 16 }, { type: 'VM_STARTED', at: 16 }],
      finalState: 'RUNNING',
    },
    {
      name: 'old-demo-01',
      tenant: 'Coding Club',
      image: 'Debian 12',
      vcpu: 2,
      ramGb: 4,
      host: 'nimbus-h4',
      cpu: 0,
      // Ran briefly, then terminated: proves a terminated VM still bills
      // for the time it really ran.
      story: [
        { type: 'VM_CREATED', at: 28 },
        { type: 'VM_STARTED', at: 28 },
        { type: 'VM_STOPPED', at: 27 },
        { type: 'VM_TERMINATED', at: 20 },
      ],
      finalState: 'TERMINATED',
    },
  ];

  for (const spec of plan) {
    const { rows } = await client.query(
      `INSERT INTO vms (name, tenant_id, host_id, image_id, vcpu, ram_gb, state, cpu_util_percent, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [
        spec.name,
        tenant(spec.tenant),
        host(spec.host),
        image(spec.image),
        spec.vcpu,
        spec.ramGb,
        spec.finalState,
        spec.cpu,
        ago(spec.story[0].at),
      ]
    );
    const vmId = rows[0].id;

    for (const step of spec.story) {
      const hostName = step.host ?? spec.host;
      await client.query(
        `INSERT INTO events (type, tenant_id, vm_id, host_id, actor, detail, at)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          step.type,
          tenant(spec.tenant),
          vmId,
          host(hostName),
          'seed',
          JSON.stringify(detailFor(step, spec, hostName)),
          ago(step.at),
        ]
      );
    }
  }

  const summary = await client.query(`
    SELECT (SELECT count(*) FROM hosts)   AS hosts,
           (SELECT count(*) FROM images)  AS images,
           (SELECT count(*) FROM tenants) AS tenants,
           (SELECT count(*) FROM users)   AS users,
           (SELECT count(*) FROM vms)     AS vms,
           (SELECT count(*) FROM events)  AS events
  `);

  console.log('\nDone.', summary.rows[0]);
  console.log('\nLogins');
  console.log(`  admin@abes.ac.in     ${adminPassword}   (platform admin)`);
  for (const [email] of tenantLogins) {
    console.log(`  ${email.padEnd(20)} ${tenantPassword}`);
  }
} finally {
  await client.end();
}

// ---------------------------------------------------------------------------

function detailFor(step, spec, hostName) {
  switch (step.type) {
    case 'VM_CREATED':
      return {
        vmName: spec.name,
        vcpu: spec.vcpu,
        ramGb: spec.ramGb,
        hostName,
        policy: 'BEST_FIT',
        image: spec.image,
      };
    case 'VM_STARTED':
      return { vmName: spec.name, hostName };
    case 'VM_STOPPED':
      return { vmName: spec.name, hostName, vcpu: spec.vcpu, ramGb: spec.ramGb };
    case 'VM_TERMINATED':
      return { vmName: spec.name, wasRunning: false };
    case 'VM_MIGRATED':
      return {
        vmName: spec.name,
        fromHostName: 'nimbus-h2',
        toHostName: hostName,
        automatic: false,
        vcpu: spec.vcpu,
        ramGb: spec.ramGb,
      };
    default:
      return {};
  }
}

async function insertMany(sql, valueRows) {
  const out = [];
  for (const values of valueRows) {
    const { rows } = await client.query(sql, values);
    out.push(rows[0]);
  }
  return out;
}

function byName(rows) {
  const map = new Map(rows.map((row) => [row.name, row.id]));
  return (name) => {
    const id = map.get(name);
    if (!id) throw new Error(`Seed error: no row named "${name}"`);
    return id;
  };
}

/** Minimal .env reader so the script needs no extra dependency. */
async function loadEnvFile(path) {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    return; // no .env.local; rely on the real environment
  }
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const index = trimmed.indexOf('=');
    if (index === -1) continue;
    const key = trimmed.slice(0, index).trim();
    let value = trimmed.slice(index + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}
