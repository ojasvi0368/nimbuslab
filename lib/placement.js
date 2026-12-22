import { hostFits } from './capacity.js';

/**
 * The scheduler: which host should a new VM go on?
 *
 * Two policies, as required by the problem statement. The admin switches
 * between them at runtime; the default comes from the config file.
 *
 *   FIRST_FIT - walk the hosts in a fixed order and take the first one with
 *               room. Cheap and predictable, but it leaves awkward gaps:
 *               early hosts fill up while later ones stay idle.
 *
 *   BEST_FIT  - of all the hosts with room, take the one that will have the
 *               least left over afterwards. This packs VMs tightly and
 *               keeps large contiguous gaps free for large VMs later, at
 *               the cost of looking at every host.
 *
 * Both are the classic bin-packing heuristics; a host is a bin with two
 * dimensions (vCPU and RAM), which is why "least left over" needs a scoring
 * function rather than a single subtraction.
 */

/**
 * Score a host for BEST_FIT: how full is it *after* the VM lands on it?
 *
 * Both dimensions are turned into a fraction of that host's capacity before
 * being added, so vCPU and RAM carry equal weight even though their raw
 * numbers differ (24 vCPU against 32 GB). A lower remaining fraction means
 * a tighter fit, so the host with the smallest score wins.
 */
export function bestFitScore(host, vcpu, ramGb) {
  const cpuLeft = (host.free.vcpu - vcpu) / host.virtual.vcpu;
  const ramLeft = (host.free.ramGb - ramGb) / host.virtual.ramGb;
  return cpuLeft + ramLeft;
}

/**
 * Choose a host.
 *
 * @param hosts   decorated hosts from lib/capacity.js
 * @param vcpu    requested vCPU
 * @param ramGb   requested RAM in GB
 * @param policy  'BEST_FIT' or 'FIRST_FIT'
 * @param exclude host ids that must not be chosen (used by migration, which
 *                must not "migrate" a VM onto the host it is already on)
 * @returns { host } on success, or { host: null, reason } on failure
 */
export function choosePlacement(hosts, vcpu, ramGb, policy, exclude = []) {
  const excluded = new Set(exclude.map(Number));
  const candidates = hosts.filter((h) => !excluded.has(Number(h.id)));
  const fitting = candidates.filter((h) => hostFits(h, vcpu, ramGb));

  if (fitting.length === 0) {
    return { host: null, reason: explainRejection(candidates, vcpu, ramGb) };
  }

  if (policy === 'FIRST_FIT') {
    // Fixed order so the result is reproducible and explainable.
    const ordered = [...fitting].sort((a, b) => a.id - b.id);
    return { host: ordered[0], reason: null };
  }

  // BEST_FIT. Ties break on host id so the outcome is deterministic.
  const ordered = [...fitting].sort((a, b) => {
    const diff = bestFitScore(a, vcpu, ramGb) - bestFitScore(b, vcpu, ramGb);
    return diff !== 0 ? diff : a.id - b.id;
  });
  return { host: ordered[0], reason: null };
}

/**
 * Say exactly why nothing fitted.
 *
 * The problem statement asks for the precise reason, e.g. "no host has
 * 12 GB free RAM". A bare "placement failed" would not do: the point of a
 * self-service console is that the user can see what to change about their
 * request.
 */
export function explainRejection(hosts, vcpu, ramGb) {
  const online = hosts.filter((h) => h.poweredOn);

  if (online.length === 0) {
    return 'No host is powered on. Ask an admin to power a host back on.';
  }

  const maxFreeVcpu = Math.max(...online.map((h) => h.free.vcpu));
  const maxFreeRam = Math.max(...online.map((h) => h.free.ramGb));

  const cpuShort = maxFreeVcpu < vcpu;
  const ramShort = maxFreeRam < ramGb;

  if (cpuShort && ramShort) {
    return `No host has ${vcpu} vCPU and ${ramGb} GB free (most free on any host: ${maxFreeVcpu} vCPU, ${maxFreeRam} GB).`;
  }
  if (ramShort) {
    return `No host has ${ramGb} GB free RAM (most free on any host: ${maxFreeRam} GB).`;
  }
  if (cpuShort) {
    return `No host has ${vcpu} free vCPU (most free on any host: ${maxFreeVcpu} vCPU).`;
  }

  // Each dimension fits on *some* host, but no single host has both at once:
  // the pool is fragmented.
  return `No single host has ${vcpu} vCPU and ${ramGb} GB free at the same time. The pool has room overall but it is split across hosts; an admin can run Consolidate to defragment it.`;
}

/**
 * Plan a consolidation pass (bonus feature).
 *
 * Re-packs every RUNNING VM onto as few hosts as possible using
 * Best-Fit-Decreasing: sort the VMs largest first, then place each one into
 * the tightest host that still has room. Sorting largest-first matters -
 * big VMs placed last tend not to fit anywhere, which is why plain Best-Fit
 * on arrival order leaves the pool fragmented.
 *
 * Returns the migrations needed and which hosts end up empty. Nothing is
 * written here: this function is pure, so it can be unit-reasoned about and
 * the caller decides whether to apply the plan.
 */
export function planConsolidation(hosts, runningVms) {
  // Start from an empty pool and re-place everything.
  const bins = hosts
    .filter((h) => h.poweredOn)
    .map((h) => ({
      id: h.id,
      name: h.name,
      freeVcpu: h.virtual.vcpu,
      freeRamGb: h.virtual.ramGb,
      totalVcpu: h.virtual.vcpu,
      totalRamGb: h.virtual.ramGb,
      assigned: [],
    }));

  // Largest first, measured by the more constrained of the two dimensions.
  const ordered = [...runningVms].sort((a, b) => {
    const weight = (vm) => vm.vcpu / 24 + vm.ram_gb / 32;
    const diff = weight(b) - weight(a);
    return diff !== 0 ? diff : a.id - b.id;
  });

  const migrations = [];
  const unplaceable = [];

  for (const vm of ordered) {
    const fitting = bins.filter(
      (bin) => bin.freeVcpu >= vm.vcpu && bin.freeRamGb >= vm.ram_gb
    );
    if (fitting.length === 0) {
      unplaceable.push(vm);
      continue;
    }

    // Tightest fit, same scoring idea as BEST_FIT above.
    fitting.sort((a, b) => {
      const score = (bin) =>
        (bin.freeVcpu - vm.vcpu) / bin.totalVcpu + (bin.freeRamGb - vm.ram_gb) / bin.totalRamGb;
      const diff = score(a) - score(b);
      return diff !== 0 ? diff : a.id - b.id;
    });

    const target = fitting[0];
    target.freeVcpu -= vm.vcpu;
    target.freeRamGb -= vm.ram_gb;
    target.assigned.push(vm.id);

    if (Number(vm.host_id) !== Number(target.id)) {
      migrations.push({ vmId: vm.id, vmName: vm.name, fromHostId: vm.host_id, toHostId: target.id });
    }
  }

  const emptyHostIds = bins.filter((bin) => bin.assigned.length === 0).map((bin) => bin.id);

  return { migrations, emptyHostIds, unplaceable };
}
