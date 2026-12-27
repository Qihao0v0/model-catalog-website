import { N } from './perm.js';

// Approximate English letter frequencies, followed by hand-tuned common
// digraph boosts. The positive floor is additive smoothing, so every entry of
// the 26 x 26 log-probability table remains finite.
const LETTER_FREQUENCY = [
  0.0812, 0.0149, 0.0271, 0.0432, 0.1202, 0.0230, 0.0203,
  0.0592, 0.0731, 0.0010, 0.0069, 0.0398, 0.0261, 0.0695,
  0.0768, 0.0182, 0.0011, 0.0602, 0.0628, 0.0910, 0.0288,
  0.0111, 0.0209, 0.0017, 0.0211, 0.0007,
];

const COMMON_DIGRAPHS = Object.freeze([
  ['TH', 56], ['HE', 54], ['IN', 48], ['ER', 47], ['AN', 45], ['RE', 44],
  ['ON', 43], ['AT', 41], ['EN', 40], ['ND', 38], ['TI', 37], ['ES', 37],
  ['OR', 36], ['TE', 35], ['OF', 35], ['ED', 34], ['IS', 33], ['IT', 33],
  ['AL', 32], ['AR', 31], ['ST', 31], ['TO', 30], ['NT', 30], ['NG', 29],
  ['SE', 28], ['HA', 27], ['AS', 27], ['OU', 26], ['IO', 25], ['LE', 25],
  ['VE', 24], ['CO', 24], ['ME', 23], ['DE', 23], ['HI', 22], ['RI', 22],
  ['RO', 21], ['IC', 21], ['NE', 21], ['EA', 20], ['RA', 20], ['CE', 20],
  ['LI', 19], ['CH', 19], ['LL', 18], ['BE', 18], ['MA', 18], ['SI', 18],
  ['OM', 17], ['UR', 17], ['PO', 16], ['LA', 16], ['DI', 16], ['NO', 16],
  ['US', 15], ['CA', 15], ['EL', 15], ['TA', 15], ['PR', 14], ['PA', 14],
  ['FO', 14], ['MI', 14], ['TR', 14], ['WI', 13], ['WH', 13], ['WO', 13],
  ['SA', 13], ['SO', 13], ['GE', 13], ['LO', 13], ['DO', 12], ['BA', 12],
  ['EC', 12], ['NA', 12], ['SH', 12], ['PL', 11], ['KI', 11], ['WE', 11],
  ['AU', 10], ['EE', 10], ['OO', 10], ['AB', 9], ['AC', 9], ['AD', 9],
  ['AG', 9], ['AI', 9], ['AM', 9], ['AP', 9], ['AW', 9], ['AY', 9],
]);

function makeBigramLogProbabilities() {
  const counts = new Float64Array(N * N);
  for (let row = 0; row < N; row += 1) {
    for (let column = 0; column < N; column += 1) {
      counts[row * N + column] = 0.25 + 400 * LETTER_FREQUENCY[row] * LETTER_FREQUENCY[column];
    }
  }
  for (const [digraph, weight] of COMMON_DIGRAPHS) {
    const row = digraph.charCodeAt(0) - 65;
    const column = digraph.charCodeAt(1) - 65;
    counts[row * N + column] += weight;
  }
  const result = new Float64Array(N * N);
  for (let row = 0; row < N; row += 1) {
    let sum = 0;
    for (let column = 0; column < N; column += 1) sum += counts[row * N + column];
    for (let column = 0; column < N; column += 1) result[row * N + column] = Math.log(counts[row * N + column] / sum);
  }
  return result;
}

export const BIGRAM_LOG_PROBS = makeBigramLogProbabilities();

export function bigramExpectedLogLikelihood(outputs, table = BIGRAM_LOG_PROBS) {
  if (!outputs || outputs.length < 2) return 0;
  const length = outputs.length;
  let total = 0;
  for (let time = 0; time < length - 1; time += 1) {
    const current = outputs[time];
    const next = outputs[time + 1];
    for (let row = 0; row < N; row += 1) {
      const left = current[row];
      if (left === 0) continue;
      const offset = row * N;
      for (let column = 0; column < N; column += 1) total += left * table[offset + column] * next[column];
    }
  }
  return total / (length - 1);
}

export function bigramLossAndOutputGradients(outputs, table = BIGRAM_LOG_PROBS) {
  const length = outputs.length;
  const gradients = Array.from({ length }, () => new Float64Array(N));
  if (length < 2) return { loss: 0, gradients };
  const denominator = length - 1;
  let expected = 0;
  for (let time = 0; time < denominator; time += 1) {
    const current = outputs[time];
    const next = outputs[time + 1];
    for (let row = 0; row < N; row += 1) {
      const left = current[row];
      if (left === 0) continue;
      const offset = row * N;
      for (let column = 0; column < N; column += 1) expected += left * table[offset + column] * next[column];
    }
    for (let row = 0; row < N; row += 1) {
      let value = 0;
      const offset = row * N;
      for (let column = 0; column < N; column += 1) value += table[offset + column] * next[column];
      gradients[time][row] -= value / denominator;
    }
    for (let column = 0; column < N; column += 1) {
      let value = 0;
      for (let row = 0; row < N; row += 1) value += current[row] * table[row * N + column];
      gradients[time + 1][column] -= value / denominator;
    }
  }
  return { loss: -expected / denominator, gradients };
}
