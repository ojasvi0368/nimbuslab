import {
  MAX_VCPU_PER_VM,
  MAX_RAM_GB_PER_VM,
} from '../config/system-parameters.js';

/**
 * Plain-English VM request parser.
 *
 * Turns "a Linux machine for a Python lab of 40 students" into a concrete
 * vCPU / RAM / image suggestion.
 *
 * This is a rule-based parser, not a call to a language model. That is a
 * deliberate choice and it is stated plainly in the README rather than
 * presented as AI: it has no API key to leak, no quota to run out of, no
 * network call in the request path, and it gives the same answer every
 * time, which means it can be demonstrated and explained line by line.
 *
 * The output is only a suggestion. It is returned to the form for the user
 * to review; nothing is created until they submit, and the real validation
 * and placement rules still apply.
 */

const IMAGE_RULES = [
  { match: /\b(ubuntu|linux|debian)\b/i, image: 'Ubuntu 22.04 LTS' },
  { match: /\b(python|django|flask|jupyter|data science|ml|machine learning)\b/i, image: 'Ubuntu 22.04 LTS' },
  { match: /\b(windows|\.net|dotnet|visual studio|c#)\b/i, image: 'Windows Server 2022' },
  { match: /\b(centos|rhel|red hat|rocky)\b/i, image: 'CentOS Stream 9' },
  { match: /\b(alpine|container|docker|kubernetes|k8s|micro ?service)\b/i, image: 'Alpine 3.19' },
];

const WORKLOAD_RULES = [
  {
    match: /\b(database|postgres|mysql|mongo|oracle)\b/i,
    vcpu: 4,
    ramGb: 16,
    why: 'a database server is memory-hungry, so RAM is weighted above vCPU',
  },
  {
    match: /\b(machine learning|ml|training|data science|jupyter|analytics)\b/i,
    vcpu: 8,
    ramGb: 16,
    why: 'model training and notebooks need both cores and memory',
  },
  {
    match: /\b(build|ci|compile|jenkins)\b/i,
    vcpu: 8,
    ramGb: 8,
    why: 'a build agent is CPU-bound',
  },
  {
    match: /\b(web|api|server|node|express|nginx)\b/i,
    vcpu: 2,
    ramGb: 4,
    why: 'a web or API server is mostly waiting on I/O',
  },
  {
    match: /\b(lab|class|workshop|practical|teaching|students?)\b/i,
    vcpu: 2,
    ramGb: 4,
    why: 'a teaching lab VM runs an editor and an interpreter',
  },
  {
    match: /\b(test|dev|development|staging|sandbox)\b/i,
    vcpu: 2,
    ramGb: 4,
    why: 'a development box does not need production sizing',
  },
];

export function parseVmRequest(text, availableImages = []) {
  const input = String(text ?? '').trim();
  if (!input) {
    return { ok: false, message: 'Describe the machine you need, in a sentence.' };
  }

  const notes = [];

  // --- explicit numbers always win over any guess ---
  const explicitVcpu = firstNumber(input, /(\d+)\s*(?:v?cpus?|cores?|vcpu)/i);
  const explicitRam = firstNumber(input, /(\d+)\s*(?:gb|gib)\s*(?:of\s*)?(?:ram|memory)?/i);

  // --- workload shape ---
  let vcpu = 2;
  let ramGb = 4;
  let rationale = 'no specific workload was recognised, so a small general-purpose size was chosen';

  for (const rule of WORKLOAD_RULES) {
    if (rule.match.test(input)) {
      vcpu = rule.vcpu;
      ramGb = rule.ramGb;
      rationale = rule.why;
      break;
    }
  }

  // --- group size scales the box up ---
  const people = firstNumber(input, /(\d+)\s*(?:students?|users?|people|members?|participants?)/i);
  if (people) {
    const multiplier = people >= 100 ? 4 : people >= 50 ? 3 : people >= 25 ? 2 : 1;
    if (multiplier > 1) {
      vcpu *= multiplier;
      ramGb *= multiplier;
      notes.push(`sized up ${multiplier}x for ${people} concurrent users`);
    } else {
      notes.push(`${people} users fit comfortably on the base size`);
    }
  }

  // --- explicit wins ---
  if (explicitVcpu) {
    vcpu = explicitVcpu;
    notes.push(`vCPU taken from the request (${explicitVcpu})`);
  }
  if (explicitRam) {
    ramGb = explicitRam;
    notes.push(`RAM taken from the request (${explicitRam} GB)`);
  }

  // --- clamp to what a single host can actually hold ---
  if (vcpu > MAX_VCPU_PER_VM) {
    notes.push(`capped at ${MAX_VCPU_PER_VM} vCPU: a VM cannot be larger than one host`);
    vcpu = MAX_VCPU_PER_VM;
  }
  if (ramGb > MAX_RAM_GB_PER_VM) {
    notes.push(`capped at ${MAX_RAM_GB_PER_VM} GB: RAM is never overcommitted`);
    ramGb = MAX_RAM_GB_PER_VM;
  }
  vcpu = Math.max(1, vcpu);
  ramGb = Math.max(1, ramGb);

  // --- image ---
  let imageName = 'Ubuntu 22.04 LTS';
  for (const rule of IMAGE_RULES) {
    if (rule.match.test(input)) {
      imageName = rule.image;
      break;
    }
  }
  const image =
    availableImages.find((candidate) => candidate.name === imageName) ?? availableImages[0] ?? null;

  // --- a readable name derived from the request ---
  const slug =
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .split('-')
      .filter((word) => word.length > 2)
      .slice(0, 3)
      .join('-') || 'vm';

  return {
    ok: true,
    suggestion: {
      name: `${slug}-01`,
      vcpu,
      ramGb,
      imageId: image?.id ?? null,
      imageName: image?.name ?? imageName,
    },
    explanation: {
      rationale,
      notes,
      matchedPeople: people ?? null,
    },
  };
}

function firstNumber(text, pattern) {
  const match = text.match(pattern);
  if (!match) return null;
  const value = Number.parseInt(match[1], 10);
  return Number.isFinite(value) && value > 0 ? value : null;
}
