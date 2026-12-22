'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiGet, apiSend } from '../../../lib/client.js';
import { Message, Stat, Loading, Empty } from '../../../components/ui.js';
import { useSession } from '../layout.js';

/**
 * Auto-scaling groups: the elasticity demonstration.
 *
 * Set a load with the slider, press Evaluate, and the group adds or
 * removes a VM according to its thresholds. One step per evaluation, on
 * purpose: an autoscaler that reacts to a single reading with every VM it
 * might need is how real ones end up oscillating.
 */
export default function ScalingPage() {
  const user = useSession();
  const isAdmin = user.role === 'ADMIN';

  const [groups, setGroups] = useState(null);
  const [images, setImages] = useState([]);
  const [tenants, setTenants] = useState([]);
  const [defaults, setDefaults] = useState(null);
  const [load, setLoad] = useState(50);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [decisions, setDecisions] = useState([]);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [groupData, imageData, tenantData] = await Promise.all([
        apiGet('/api/scaling'),
        apiGet('/api/images'),
        apiGet('/api/tenants'),
      ]);
      setGroups(groupData.groups);
      setDefaults(groupData.defaults);
      setImages(imageData.images);
      setTenants(tenantData.tenants);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function applyLoad() {
    setBusy(true);
    setError('');
    try {
      const result = await apiSend('/api/load', 'POST', { percent: Number(load), spread: 8 });
      setSuccess(result.message);
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function evaluate(group) {
    setBusy(true);
    setError('');
    try {
      const { decision } = await apiSend(`/api/scaling/${group.id}/evaluate`, 'POST');
      setDecisions((previous) => [{ ...decision, at: new Date() }, ...previous].slice(0, 8));
      setSuccess(
        decision.action === 'NONE'
          ? `No change: ${decision.reason}.`
          : `${decision.action.replace('_', ' ').toLowerCase()} — ${decision.reason}.`
      );
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!groups) return <Loading what="auto-scaling groups" />;

  return (
    <>
      <h1 className="page-title">Auto-scaling</h1>
      <p className="page-sub">
        A group owns a VM template and two CPU thresholds. Above the upper one it adds a VM from
        the template; below the lower one it stops one; minimum and maximum size bound it so a
        runaway metric cannot swallow the pool.
      </p>

      <Message kind="error" onDismiss={() => setError('')}>
        {error}
      </Message>
      <Message kind="success" onDismiss={() => setSuccess('')}>
        {success}
      </Message>

      <div className="card section">
        <h3>Simulate load</h3>
        <p className="small dim" style={{ marginTop: 0 }}>
          There is no real guest to measure, so this writes a CPU figure onto{' '}
          {isAdmin ? 'every running VM in the pool' : `${user.tenantName}'s running VMs`} for the
          scaler to react to. The scaling logic itself is real.
        </p>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            type="range"
            min="0"
            max="100"
            value={load}
            onChange={(e) => setLoad(e.target.value)}
            style={{ flex: 1, minWidth: 200 }}
            aria-label="Simulated CPU load"
          />
          <strong style={{ minWidth: 48 }}>{load}%</strong>
          <button className="primary" onClick={applyLoad} disabled={busy}>
            Apply load
          </button>
        </div>
      </div>

      <div className="section-head">
        <h2>
          Groups <span className="dim small">({groups.length})</span>
        </h2>
        <button className="tiny" onClick={refresh}>
          Refresh
        </button>
      </div>

      {groups.length === 0 ? (
        <Empty>No scaling groups yet. Create one below.</Empty>
      ) : (
        <div className="grid grid-2 section">
          {groups.map((group) => (
            <div className="card" key={group.id}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 8,
                }}
              >
                <h3 style={{ margin: 0 }}>{group.name}</h3>
                <span className="badge neutral">
                  {group.runningMembers} / {group.maxSize} VMs
                </span>
              </div>
              <div className="small dim" style={{ marginBottom: 10 }}>
                {isAdmin ? `${group.tenantName} · ` : ''}template {group.templateVcpu} vCPU ·{' '}
                {group.templateRamGb} GB · {group.image}
              </div>

              <div className="grid grid-stats" style={{ marginBottom: 10 }}>
                <Stat label="Average CPU" value={`${group.avgCpu}%`} />
                <Stat
                  label="Thresholds"
                  value={`${group.scaleInCpuPct}–${group.scaleOutCpuPct}%`}
                  sub={`size ${group.minSize}–${group.maxSize}`}
                />
              </div>

              <button className="primary" onClick={() => evaluate(group)} disabled={busy}>
                Evaluate now
              </button>
            </div>
          ))}
        </div>
      )}

      {decisions.length > 0 ? (
        <div className="section">
          <h2 style={{ fontSize: 17 }}>Recent decisions</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Group</th>
                  <th>Action</th>
                  <th className="num">Avg CPU</th>
                  <th className="num">Size</th>
                  <th>Why</th>
                </tr>
              </thead>
              <tbody>
                {decisions.map((decision, index) => (
                  <tr key={index}>
                    <td>{decision.groupName}</td>
                    <td>
                      <span
                        className={`badge ${
                          decision.action === 'SCALE_OUT'
                            ? 'running'
                            : decision.action === 'SCALE_IN'
                              ? 'stopped'
                              : decision.action === 'BLOCKED'
                                ? 'off'
                                : 'terminated'
                        }`}
                      >
                        {decision.action.replace('_', ' ').toLowerCase()}
                      </span>
                    </td>
                    <td className="num">{decision.avgCpu}%</td>
                    <td className="num">
                      {decision.sizeBefore} → {decision.sizeAfter}
                    </td>
                    <td className="wrap small">{decision.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      <CreateGroupCard
        isAdmin={isAdmin}
        images={images}
        tenants={tenants}
        defaults={defaults}
        onDone={(message) => {
          setSuccess(message);
          refresh();
        }}
        onError={setError}
      />
    </>
  );
}

function CreateGroupCard({ isAdmin, images, tenants, defaults, onDone, onError }) {
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!defaults || form) return;
    setForm({
      name: '',
      tenantId: tenants[0]?.id ?? '',
      imageId: images[0]?.id ?? '',
      templateVcpu: 2,
      templateRamGb: 4,
      scaleOutCpuPct: defaults.scaleOutCpuPct,
      scaleInCpuPct: defaults.scaleInCpuPct,
      minSize: defaults.minSize,
      maxSize: defaults.maxSize,
    });
  }, [defaults, images, tenants, form]);

  if (!form) return null;

  function set(field, value) {
    setForm((previous) => ({ ...previous, [field]: value }));
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const payload = {
        name: form.name,
        imageId: Number(form.imageId),
        templateVcpu: Number(form.templateVcpu),
        templateRamGb: Number(form.templateRamGb),
        scaleOutCpuPct: Number(form.scaleOutCpuPct),
        scaleInCpuPct: Number(form.scaleInCpuPct),
        minSize: Number(form.minSize),
        maxSize: Number(form.maxSize),
      };
      if (isAdmin) payload.tenantId = Number(form.tenantId);

      const result = await apiSend('/api/scaling', 'POST', payload);
      onDone(result.message);
      set('name', '');
    } catch (err) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <h3>New scaling group</h3>
      <form onSubmit={submit}>
        <div className="field-row">
          <div className="field">
            <label htmlFor="g-name">Name</label>
            <input
              id="g-name"
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
              placeholder="contest-workers"
              required
            />
          </div>
          {isAdmin ? (
            <div className="field">
              <label htmlFor="g-tenant">Tenant</label>
              <select
                id="g-tenant"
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
            <label htmlFor="g-image">Template image</label>
            <select id="g-image" value={form.imageId} onChange={(e) => set('imageId', e.target.value)}>
              {images.map((image) => (
                <option key={image.id} value={image.id}>
                  {image.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="g-vcpu">Template vCPU</label>
            <input
              id="g-vcpu"
              type="number"
              min="1"
              max="24"
              value={form.templateVcpu}
              onChange={(e) => set('templateVcpu', e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="g-ram">Template RAM (GB)</label>
            <input
              id="g-ram"
              type="number"
              min="1"
              max="32"
              value={form.templateRamGb}
              onChange={(e) => set('templateRamGb', e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="g-out">Scale out above (%)</label>
            <input
              id="g-out"
              type="number"
              min="1"
              max="100"
              value={form.scaleOutCpuPct}
              onChange={(e) => set('scaleOutCpuPct', e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="g-in">Scale in below (%)</label>
            <input
              id="g-in"
              type="number"
              min="0"
              max="99"
              value={form.scaleInCpuPct}
              onChange={(e) => set('scaleInCpuPct', e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="g-min">Min size</label>
            <input
              id="g-min"
              type="number"
              min="0"
              max="20"
              value={form.minSize}
              onChange={(e) => set('minSize', e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="g-max">Max size</label>
            <input
              id="g-max"
              type="number"
              min="1"
              max="20"
              value={form.maxSize}
              onChange={(e) => set('maxSize', e.target.value)}
            />
          </div>
        </div>
        <button className="primary" type="submit" disabled={busy}>
          {busy ? 'Creating…' : 'Create group'}
        </button>
        <span className="hint" style={{ marginLeft: 12 }}>
          The group immediately creates enough VMs to reach its minimum size.
        </span>
      </form>
    </div>
  );
}
