'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiGet, apiSend, formatTime } from '../../../lib/client.js';
import { Message, StateBadge, Loading, Empty } from '../../../components/ui.js';
import { useSession } from '../layout.js';

/**
 * Virtual machines: create, run the lifecycle, and migrate.
 *
 * A tenant user sees and acts on only their own VMs - enforced on the
 * server, not here. Migration is admin-only, because which host a VM sits
 * on is an infrastructure decision, not a tenant one.
 */
export default function VmsPage() {
  const user = useSession();
  const isAdmin = user.role === 'ADMIN';

  const [vms, setVms] = useState(null);
  const [hosts, setHosts] = useState([]);
  const [images, setImages] = useState([]);
  const [tenants, setTenants] = useState([]);
  const [policy, setPolicy] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    try {
      const [vmData, hostData, imageData, tenantData] = await Promise.all([
        apiGet('/api/vms'),
        apiGet('/api/hosts'),
        apiGet('/api/images'),
        apiGet('/api/tenants'),
      ]);
      setVms(vmData.vms);
      setHosts(hostData.hosts);
      setPolicy(hostData.placementPolicy);
      setImages(imageData.images);
      setTenants(tenantData.tenants);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function act(vm, action, extra = {}) {
    setBusyId(vm.id);
    setError('');
    setSuccess('');
    try {
      const result = await apiSend(`/api/vms/${vm.id}`, 'PATCH', { action, ...extra });
      setSuccess(result.message);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  if (!vms) return <Loading what="virtual machines" />;

  return (
    <>
      <h1 className="page-title">Virtual machines</h1>
      <p className="page-sub">
        Request a VM and the scheduler places it on a host using the{' '}
        <strong>{policy.replace('_', '-').toLowerCase()}</strong> policy. If nothing in the pool
        can take it, the request is refused with the reason rather than queued.
      </p>

      <Message kind="error" onDismiss={() => setError('')}>
        {error}
      </Message>
      <Message kind="success" onDismiss={() => setSuccess('')}>
        {success}
      </Message>

      <CreateVmCard
        isAdmin={isAdmin}
        images={images}
        tenants={tenants}
        onCreated={(message) => {
          setSuccess(message);
          setError('');
          load();
        }}
        onError={(message) => {
          setError(message);
          setSuccess('');
        }}
      />

      <div className="section-head" style={{ marginTop: 28 }}>
        <h2>
          {isAdmin ? 'Every VM in the pool' : `VMs belonging to ${user.tenantName}`}{' '}
          <span className="dim small">({vms.length})</span>
        </h2>
        <button className="tiny" onClick={load}>
          Refresh
        </button>
      </div>

      {vms.length === 0 ? (
        <Empty>No virtual machines yet. Create one above.</Empty>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                {isAdmin && <th>Tenant</th>}
                <th>Size</th>
                <th>Image</th>
                <th>Host</th>
                <th>State</th>
                <th className="num">CPU</th>
                <th>Created</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {vms.map((vm) => (
                <tr key={vm.id}>
                  <td>
                    {vm.name}
                    {vm.group ? (
                      <div className="small dim">group: {vm.group.name}</div>
                    ) : null}
                  </td>
                  {isAdmin && <td>{vm.tenant.name}</td>}
                  <td className="mono">
                    {vm.vcpu} vCPU · {vm.ramGb} GB
                  </td>
                  <td className="small">{vm.image.name}</td>
                  <td>
                    {vm.host ? vm.host.name : <span className="dim">unassigned</span>}
                    {vm.host && !vm.host.poweredOn ? (
                      <div className="small" style={{ color: 'var(--danger)' }}>
                        host is off
                      </div>
                    ) : null}
                  </td>
                  <td>
                    <StateBadge state={vm.state} />
                  </td>
                  <td className="num">{vm.state === 'RUNNING' ? `${vm.cpuUtilPercent}%` : '-'}</td>
                  <td className="small dim">{formatTime(vm.createdAt)}</td>
                  <td>
                    <VmActions
                      vm={vm}
                      hosts={hosts}
                      isAdmin={isAdmin}
                      busy={busyId === vm.id}
                      onAct={act}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function VmActions({ vm, hosts, isAdmin, busy, onAct }) {
  const [target, setTarget] = useState('');

  if (vm.state === 'TERMINATED') {
    return <span className="dim small">terminated</span>;
  }

  const migrationTargets = hosts.filter(
    (host) => host.poweredOn && Number(host.id) !== Number(vm.host?.id)
  );

  return (
    <div className="btn-row">
      {vm.state === 'STOPPED' ? (
        <button className="tiny primary" disabled={busy} onClick={() => onAct(vm, 'start')}>
          Start
        </button>
      ) : (
        <button className="tiny" disabled={busy} onClick={() => onAct(vm, 'stop')}>
          Stop
        </button>
      )}

      {isAdmin && vm.state === 'RUNNING' ? (
        <>
          <select
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            style={{ width: 'auto', padding: '4px 8px', fontSize: 12.5 }}
            aria-label={`Migration target for ${vm.name}`}
          >
            <option value="">migrate to…</option>
            {migrationTargets.map((host) => (
              <option key={host.id} value={host.id}>
                {host.name} ({host.free.vcpu} vCPU, {host.free.ramGb} GB free)
              </option>
            ))}
          </select>
          <button
            className="tiny"
            disabled={busy || !target}
            onClick={() => {
              onAct(vm, 'migrate', { targetHostId: Number(target) });
              setTarget('');
            }}
          >
            Go
          </button>
        </>
      ) : null}

      <button
        className="tiny danger"
        disabled={busy}
        onClick={() => {
          if (confirm(`Terminate "${vm.name}"? This cannot be undone.`)) onAct(vm, 'terminate');
        }}
      >
        Terminate
      </button>
    </div>
  );
}

function CreateVmCard({ isAdmin, images, tenants, onCreated, onError }) {
  const [form, setForm] = useState({ name: '', vcpu: 2, ramGb: 4, imageId: '', tenantId: '' });
  const [busy, setBusy] = useState(false);
  const [nlText, setNlText] = useState('');
  const [nlNote, setNlNote] = useState('');

  useEffect(() => {
    setForm((previous) => ({
      ...previous,
      imageId: previous.imageId || images[0]?.id || '',
      tenantId: previous.tenantId || tenants[0]?.id || '',
    }));
  }, [images, tenants]);

  function set(field, value) {
    setForm((previous) => ({ ...previous, [field]: value }));
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const payload = {
        name: form.name,
        vcpu: Number(form.vcpu),
        ramGb: Number(form.ramGb),
        imageId: Number(form.imageId),
      };
      if (isAdmin) payload.tenantId = Number(form.tenantId);

      const result = await apiSend('/api/vms', 'POST', payload);
      onCreated(result.message);
      setForm((previous) => ({ ...previous, name: '' }));
      setNlNote('');
      setNlText('');
    } catch (err) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function parse() {
    if (!nlText.trim()) return;
    try {
      const result = await apiSend('/api/parse-request', 'POST', { text: nlText });
      if (!result.ok) {
        setNlNote(result.message);
        return;
      }
      const { suggestion, explanation } = result;
      setForm((previous) => ({
        ...previous,
        name: suggestion.name,
        vcpu: suggestion.vcpu,
        ramGb: suggestion.ramGb,
        imageId: suggestion.imageId ?? previous.imageId,
      }));
      setNlNote(
        `Suggested ${suggestion.vcpu} vCPU and ${suggestion.ramGb} GB on ${suggestion.imageName}, because ${explanation.rationale}` +
          (explanation.notes.length ? `; ${explanation.notes.join('; ')}` : '') +
          '. Review it before creating.'
      );
    } catch (err) {
      onError(err.message);
    }
  }

  return (
    <div className="card">
      <h3>Request a virtual machine</h3>

      <div className="field">
        <label htmlFor="nl">Describe it in plain English (optional)</label>
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            id="nl"
            placeholder="a Linux machine for a Python lab of 40 students"
            value={nlText}
            onChange={(e) => setNlText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                parse();
              }
            }}
          />
          <button type="button" onClick={parse} disabled={!nlText.trim()}>
            Fill form
          </button>
        </div>
        <div className="hint">
          A rule-based parser, not an AI service: it reads keywords and numbers out of the
          sentence and fills the fields below for you to check.
        </div>
        {nlNote ? (
          <div className="msg info" style={{ marginTop: 8 }}>
            {nlNote}
          </div>
        ) : null}
      </div>

      <form onSubmit={submit}>
        <div className="field-row">
          <div className="field">
            <label htmlFor="name">Name</label>
            <input
              id="name"
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
              placeholder="python-lab-02"
              required
            />
          </div>

          {isAdmin ? (
            <div className="field">
              <label htmlFor="tenant">Tenant</label>
              <select
                id="tenant"
                value={form.tenantId}
                onChange={(e) => set('tenantId', e.target.value)}
              >
                {tenants.map((tenant) => (
                  <option key={tenant.id} value={tenant.id}>
                    {tenant.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div className="field">
            <label htmlFor="vcpu">vCPU</label>
            <input
              id="vcpu"
              type="number"
              min="1"
              max="24"
              value={form.vcpu}
              onChange={(e) => set('vcpu', e.target.value)}
              required
            />
          </div>

          <div className="field">
            <label htmlFor="ram">RAM (GB)</label>
            <input
              id="ram"
              type="number"
              min="1"
              max="32"
              value={form.ramGb}
              onChange={(e) => set('ramGb', e.target.value)}
              required
            />
          </div>

          <div className="field">
            <label htmlFor="image">OS image</label>
            <select id="image" value={form.imageId} onChange={(e) => set('imageId', e.target.value)}>
              {images.map((image) => (
                <option key={image.id} value={image.id}>
                  {image.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <button className="primary" type="submit" disabled={busy}>
          {busy ? 'Placing…' : 'Create and place'}
        </button>
        <span className="hint" style={{ marginLeft: 12 }}>
          The VM boots straight into Running, which is when billing starts.
        </span>
      </form>
    </div>
  );
}
