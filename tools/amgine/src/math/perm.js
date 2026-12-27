/**
 * Permutations use the convention p[source] = destination.
 * Applying p to a vector therefore writes output[p[i]] = input[i].
 */
export const N = 26;
export const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function mod(value, size = N) {
  return ((value % size) + size) % size;
}

export function identityPermutation(size = N) {
  return Array.from({ length: size }, (_, index) => index);
}

export function permutationFromWiring(wiring) {
  const text = String(wiring).trim().toUpperCase();
  if (text.length !== N || !/^[A-Z]{26}$/.test(text)) {
    throw new Error('置换接线必须是 26 个 A-Z 字符');
  }
  return validatePermutation(Array.from(text, (letter) => letter.charCodeAt(0) - 65));
}

export function permutationToWiring(permutation) {
  validatePermutation(permutation);
  return permutation.map((value) => ALPHABET[value]).join('');
}

export function validatePermutation(permutation, size = N) {
  if (!permutation || permutation.length !== size) {
    throw new Error(`置换长度必须是 ${size}`);
  }
  const seen = new Uint8Array(size);
  for (const value of permutation) {
    if (!Number.isInteger(value) || value < 0 || value >= size || seen[value]) {
      throw new Error('置换必须恰好包含每个索引一次');
    }
    seen[value] = 1;
  }
  return Array.from(permutation);
}

export function inversePermutation(permutation) {
  validatePermutation(permutation);
  const inverse = new Array(N);
  for (let source = 0; source < N; source += 1) inverse[permutation[source]] = source;
  return inverse;
}

/** Compose outer(inner(x)). */
export function composePermutations(outer, inner) {
  validatePermutation(outer);
  validatePermutation(inner);
  return inner.map((value) => outer[value]);
}

/**
 * R(k) has matrix entries R0[(i+k) mod N, (j+k) mod N].
 * Under the source-to-destination convention this is
 * shifted[j] = (base[(j+k)] - k) mod N.
 */
export function cyclicShiftPermutation(base, shift) {
  validatePermutation(base);
  const k = mod(Math.trunc(shift));
  return base.map((_, source) => mod(base[mod(source + k)] - k));
}

export function applyPermutation(permutation, vector, output = new Float64Array(vector.length)) {
  validatePermutation(permutation, vector.length);
  output.fill(0);
  for (let source = 0; source < vector.length; source += 1) {
    output[permutation[source]] = vector[source];
  }
  return output;
}

export function applyInversePermutation(permutation, vector, output = new Float64Array(vector.length)) {
  validatePermutation(permutation, vector.length);
  output.fill(0);
  for (let source = 0; source < vector.length; source += 1) {
    output[source] = vector[permutation[source]];
  }
  return output;
}

export function effectiveShift(position, ring) {
  return mod(Math.trunc(position) - Math.trunc(ring));
}

export const DEFAULT_ROTOR_WIRINGS = Object.freeze([
  'EKMFLGDQVZNTOWYHXUSPAIBRCJ',
  'AJDKSIRUXBLHWTMCQGZNPYFVOE',
  'BDFHJLCPRTXVZNYEIWGAKMUSQO',
]);

export const DEFAULT_ROTOR_NOTCHES = Object.freeze([
  Object.freeze([16]),
  Object.freeze([4]),
  Object.freeze([21]),
]);

export const DEFAULT_PAIRING_WIRING = 'EJMZALYXVBWFCRQUONTSPIKHGD';

/** Normalize one or more notch trigger positions to a unique 0-based array. */
export function normalizeNotches(value, fallback = [0]) {
  let values = value;
  if (typeof values === 'string') {
    const text = values.trim();
    if (!text) values = fallback;
    else if (text.startsWith('[')) {
      try {
        values = JSON.parse(text);
      } catch {
        throw new Error('notch 必须是 0 到 25 的整数，或形如 [12, 25] 的列表');
      }
    } else {
      values = text.split(',').map((item) => item.trim());
    }
  }
  if (!Array.isArray(values)) values = [values];
  const normalized = values
    .map((item) => Number(item))
    .filter((item) => Number.isFinite(item) && Number.isInteger(item))
    .map((item) => mod(item));
  if (normalized.length !== values.length || normalized.length === 0) {
    throw new Error('notch 必须是 0 到 25 的整数，或形如 [12, 25] 的列表');
  }
  return Array.from(new Set(normalized));
}

export function formatNotches(notches) {
  return `[${normalizeNotches(notches).join(', ')}]`;
}

export const DEFAULT_ROTORS = Object.freeze(
  DEFAULT_ROTOR_WIRINGS.map((wiring) => Object.freeze(permutationFromWiring(wiring))),
);

export function normalizeRotorConfig(rotors = []) {
  return Array.from({ length: 3 }, (_, index) => {
    const source = rotors[index] || {};
    const wiring = source.wiring ?? DEFAULT_ROTOR_WIRINGS[index];
    return {
      position: mod(Number.isFinite(Number(source.position)) ? Number(source.position) : 0),
      ring: mod(Number.isFinite(Number(source.ring)) ? Number(source.ring) : 0),
      notch: normalizeNotches(source.notch ?? DEFAULT_ROTOR_NOTCHES[index]),
      wiring: permutationToWiring(permutationFromWiring(wiring)),
    };
  });
}

export function shiftedRotor(base, rotorConfig) {
  return cyclicShiftPermutation(base, effectiveShift(rotorConfig.position, rotorConfig.ring));
}

function increment(config, index) {
  config[index].position = mod(config[index].position + 1);
}

/**
 * The default mode is an odometer. With doubleStep enabled, R1 is the fast
 * rotor. The current notch state is inspected before the simultaneous step.
 */
export function createStepper(rotors = [], doubleStep = true) {
  const initial = normalizeRotorConfig(rotors);
  const state = normalizeRotorConfig(initial);

  return {
    doubleStep: Boolean(doubleStep),
    reset(nextRotors = initial) {
      const next = normalizeRotorConfig(nextRotors);
      for (let index = 0; index < 3; index += 1) Object.assign(state[index], next[index]);
      return this.getState();
    },
    getState() {
      return state.map((rotor) => ({ ...rotor }));
    },
    tick() {
      if (this.doubleStep) {
        const middleAtNotch = state[1].notch.includes(state[1].position);
        const rightAtNotch = state[0].notch.includes(state[0].position);
        if (middleAtNotch) {
          increment(state, 0);
          increment(state, 1);
          increment(state, 2);
        } else if (rightAtNotch) {
          increment(state, 0);
          increment(state, 1);
        } else {
          increment(state, 0);
        }
      } else {
        const rightWraps = state[2].position === N - 1;
        const middleWraps = state[1].position === N - 1;
        increment(state, 2);
        if (rightWraps) increment(state, 1);
        if (rightWraps && middleWraps) increment(state, 0);
      }
      return this.getState();
    },
    positions(length) {
      const snapshot = this.getState();
      const result = [];
      this.reset(initial);
      for (let index = 0; index < length; index += 1) {
        this.tick();
        result.push(this.getState());
      }
      this.reset(snapshot);
      return result;
    },
  };
}

export function createPairing(permutation = null) {
  if (permutation == null) return createPairing(permutationFromWiring(DEFAULT_PAIRING_WIRING));
  if (permutation) {
    const candidate = validatePermutation(permutation);
    for (let index = 0; index < N; index += 1) {
      if (candidate[index] === index || candidate[candidate[index]] !== index) {
        throw new Error('B 必须是无自环的 2-轮换对合置换');
      }
    }
    return candidate;
  }
  const pairing = identityPermutation();
  for (let index = 0; index < N / 2; index += 1) {
    pairing[index] = index + N / 2;
    pairing[index + N / 2] = index;
  }
  return pairing;
}

export function serializeRotorConfig(rotors, doubleStep = true, pairing = null, settings = null) {
  const normalizedRotors = normalizeRotorConfig(rotors);
  const normalizedPairing = pairing == null
    ? createPairing()
    : (typeof pairing === 'string' ? createPairing(permutationFromWiring(pairing)) : createPairing(pairing));
  const payload = {
    version: 1,
    doubleStep: Boolean(doubleStep),
    rotors: normalizedRotors,
    B: permutationToWiring(normalizedPairing),
  };
  if (settings && typeof settings === 'object') {
    payload.settings = { ...settings };
    for (const key of ['tau', 'minTau', 'anneal', 'sinkhornSteps', 'learningRate', 'stepsPerFrame', 'lambdaDisc', 'lambdaTrace', 'traceTarget']) {
      if (key in settings) payload[key] = settings[key];
    }
  }
  return JSON.stringify(payload, null, 2);
}

export function parseRotorConfig(text) {
  const parsed = JSON.parse(text);
  const rotors = normalizeRotorConfig(parsed.rotors || parsed);
  const bValue = parsed.B ?? parsed.bWiring ?? parsed.pairing;
  const pairing = bValue == null
    ? createPairing()
    : createPairing(typeof bValue === 'string' ? permutationFromWiring(bValue) : bValue);
  const settings = parsed.settings && typeof parsed.settings === 'object'
    ? { ...parsed.settings }
    : Object.fromEntries(['tau', 'minTau', 'anneal', 'sinkhornSteps', 'learningRate', 'stepsPerFrame', 'lambdaDisc', 'lambdaTrace', 'traceTarget']
      .filter((key) => key in parsed).map((key) => [key, parsed[key]]));
  return {
    rotors,
    doubleStep: parsed.doubleStep == null ? true : Boolean(parsed.doubleStep),
    pairing,
    bWiring: permutationToWiring(pairing),
    settings: Object.keys(settings).length ? settings : null,
  };
}

// A small deterministic generator is useful for reproducible presets and tests.
export function seededRandom(seed = 1) {
  let state = (Number(seed) >>> 0) || 1;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

export function randomPermutation(seed = 1) {
  const random = seededRandom(seed);
  const result = identityPermutation();
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [result[index], result[swap]] = [result[swap], result[index]];
  }
  return result;
}
