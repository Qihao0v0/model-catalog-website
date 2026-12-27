import {
  N,
  applyPermutation,
  composePermutations,
  createPairing,
  createStepper,
  effectiveShift,
  inversePermutation,
  normalizeRotorConfig,
  normalizeNotches,
  permutationFromWiring,
  permutationToWiring,
  seededRandom,
  shiftedRotor,
} from './perm.js';
import { bigramLossAndOutputGradients, BIGRAM_LOG_PROBS } from './bigram.js';
import { sinkhornBackward, sinkhornForward } from './sinkhorn.js';

const SIZE = N * N;
const EPSILON = 1e-12;

function matrixIndex(row, column) {
  return row * N + column;
}

function normalizeInput(text) {
  const result = String(text ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  return result;
}

function normalizeTarget(text) {
  return String(text ?? '').toUpperCase().replace(/[^A-Z_?*]/g, '');
}

export function textToIndices(text) {
  return Array.from(text, (letter) => letter.charCodeAt(0) - 65);
}

export function indicesToText(indices) {
  return Array.from(indices, (value) => (value >= 0 && value < N ? String.fromCharCode(65 + value) : '?')).join('');
}

/** Convert UI fields into explicit input indices and masked targets. */
export function prepareTrainingData(options = {}) {
  const inputText = normalizeInput(options.input || 'HELLOWORLD');
  const input = inputText || 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const inputIndices = textToIndices(input);
  const lossMode = options.lossMode === 'bigram' ? 'bigram' : 'match';
  const matchMode = options.matchMode === 'fragment' ? 'fragment' : 'aligned';
  const targetText = normalizeTarget(options.target || '');
  const offset = Math.max(0, Math.min(inputIndices.length, Math.trunc(Number(options.offset) || 0)));

  if (lossMode === 'bigram') {
    return {
      input,
      inputIndices,
      positions: inputIndices.map((_, index) => index),
      targetIndices: [],
      targetText,
      validCount: 0,
      lossMode,
      matchMode,
      offset: 0,
    };
  }

  const start = matchMode === 'fragment' ? offset : 0;
  const available = Math.max(0, inputIndices.length - start);
  const length = Math.min(available, targetText.length);
  const positions = [];
  const targetIndices = [];
  for (let index = 0; index < length; index += 1) {
    const symbol = targetText[index];
    positions.push(start + index);
    targetIndices.push(/[A-Z]/.test(symbol) ? symbol.charCodeAt(0) - 65 : -1);
  }
  return {
    input,
    inputIndices,
    positions,
    targetIndices,
    targetText,
    validCount: targetIndices.filter((value) => value >= 0).length,
    lossMode,
    matchMode,
    offset: start,
  };
}

function initialParameters(seed = 7) {
  const random = seededRandom(seed);
  const parameters = new Float64Array(SIZE);
  for (let row = 0; row < N; row += 1) {
    for (let column = row; column < N; column += 1) {
      const value = row === column ? 0.65 + 0.15 * random() : (random() - 0.5) * 0.16;
      parameters[matrixIndex(row, column)] = value;
      parameters[matrixIndex(column, row)] = value;
    }
  }
  return parameters;
}

function applyPairing(pairing, vector, output = new Float64Array(N)) {
  output.fill(0);
  for (let source = 0; source < N; source += 1) output[pairing[source]] = vector[source];
  return output;
}

function pairingMatrix(pairing) {
  const matrix = new Float64Array(SIZE);
  for (let source = 0; source < N; source += 1) matrix[matrixIndex(pairing[source], source)] = 1;
  return matrix;
}

function makeInputColumn(S, inputIndex) {
  const vector = new Float64Array(N);
  for (let row = 0; row < N; row += 1) vector[row] = S[matrixIndex(row, inputIndex)];
  return vector;
}

function applySymmetricCore(S, B, U, UInverse, inputIndex) {
  const xThroughS = makeInputColumn(S, inputIndex);
  const afterU = applyPermutation(U, xThroughS);
  const afterB = applyPairing(B, afterU);
  const afterInverseU = applyPermutation(UInverse, afterB);
  const output = new Float64Array(N);
  for (let row = 0; row < N; row += 1) {
    let value = 0;
    const offset = row * N;
    for (let column = 0; column < N; column += 1) value += S[offset + column] * afterInverseU[column];
    output[row] = value;
  }
  return { output, xThroughS, afterInverseU, UInverse };
}

function addOuterProduct(target, left, right) {
  for (let row = 0; row < N; row += 1) {
    const leftValue = left[row];
    if (leftValue === 0) continue;
    const offset = row * N;
    for (let column = 0; column < N; column += 1) target[offset + column] += leftValue * right[column];
  }
}

function addSGradientForExample(S, B, U, UInverse, inputIndex, upstream, afterInverseU, gradS) {
  // Gradient through p = S e.
  addOuterProduct(gradS, upstream, afterInverseU);

  // Gradient through e = U^T B U S x.
  const gradE = new Float64Array(N);
  for (let row = 0; row < N; row += 1) {
    let value = 0;
    for (let column = 0; column < N; column += 1) value += S[matrixIndex(column, row)] * upstream[column];
    gradE[row] = value;
  }
  const gradBOutput = applyPermutation(U, gradE);
  const gradCore = applyPairing(B, gradBOutput);
  const gradInput = applyPermutation(UInverse, gradCore);
  for (let row = 0; row < N; row += 1) gradS[matrixIndex(row, inputIndex)] += gradInput[row];
}

function buildU(rotorPositions, rotorBases) {
  const r1 = shiftedRotor(rotorBases[0], rotorPositions[0]);
  const r2 = shiftedRotor(rotorBases[1], rotorPositions[1]);
  const r3 = shiftedRotor(rotorBases[2], rotorPositions[2]);
  return composePermutations(r3, composePermutations(r2, r1));
}

function maxArrayAbs(values) {
  let max = 0;
  for (const value of values) max = Math.max(max, Math.abs(value));
  return max;
}

export class DifferentiablePermutationModel {
  constructor(options = {}) {
    this.A = options.A ? Float64Array.from(options.A) : initialParameters(options.seed ?? 7);
    if (this.A.length !== SIZE) throw new Error(`A 必须包含 ${SIZE} 个元素`);
    this.rotors = normalizeRotorConfig(options.rotors || [
      { position: 0, ring: 0, notch: [16] },
      { position: 4, ring: 0, notch: [4] },
      { position: 9, ring: 0, notch: [21] },
    ]);
    this.rotorBases = this.rotors.map((rotor) => permutationFromWiring(rotor.wiring));
    this.doubleStep = options.doubleStep == null ? true : Boolean(options.doubleStep);
    const pairingValue = options.B ?? options.bWiring ?? options.pairing;
    this.pairing = pairingValue == null
      ? createPairing()
      : createPairing(typeof pairingValue === 'string' ? permutationFromWiring(pairingValue) : pairingValue);
    this.B = pairingMatrix(this.pairing);
    this.tau = Number(options.tau) > 0 ? Number(options.tau) : 1;
    this.minTau = Number(options.minTau) > 0 ? Number(options.minTau) : 0.25;
    this.anneal = Boolean(options.anneal);
    this.annealRate = Number(options.annealRate) > 0 ? Number(options.annealRate) : 0.002;
    this.sinkhornSteps = Math.max(1, Math.trunc(Number(options.sinkhornSteps) || 25));
    this.learningRate = Number(options.learningRate) > 0 ? Number(options.learningRate) : 0.02;
    this.stepsPerFrame = Math.max(1, Math.min(100, Math.trunc(Number(options.stepsPerFrame) || 10)));
    this.lambdaDisc = Number(options.lambdaDisc) >= 0 ? Number(options.lambdaDisc) : 0;
    this.lambdaTrace = Number(options.lambdaTrace) >= 0 ? Number(options.lambdaTrace) : 0.005;
    this.traceTarget = Number.isFinite(Number(options.traceTarget)) ? Number(options.traceTarget) : 6;
    this.gradClip = Number(options.gradClip) > 0 ? Number(options.gradClip) : 5;
    this.beta1 = 0.9;
    this.beta2 = 0.999;
    this.adamEpsilon = 1e-8;
    this.m = new Float64Array(SIZE);
    this.v = new Float64Array(SIZE);
    this.optimizerStep = 0;
    this.totalUpdates = 0;
  }

  get temperature() {
    if (!this.anneal) return this.tau;
    return Math.max(this.minTau, this.tau * Math.exp(-this.annealRate * this.totalUpdates));
  }

  reset(seed = 7) {
    this.A = initialParameters(seed);
    this.m.fill(0);
    this.v.fill(0);
    this.optimizerStep = 0;
    this.totalUpdates = 0;
  }

  randomize(seed = Date.now()) {
    this.A = initialParameters(seed);
    this.m.fill(0);
    this.v.fill(0);
    this.optimizerStep = 0;
    this.totalUpdates = 0;
  }

  setRotor(index, field, value) {
    if (index < 0 || index >= 3 || !['position', 'ring', 'notch', 'wiring'].includes(field)) return;
    if (field === 'wiring') {
      const normalized = permutationToWiring(permutationFromWiring(value));
      this.rotors[index].wiring = normalized;
      this.rotorBases[index] = permutationFromWiring(normalized);
      return;
    }
    if (field === 'notch') {
      this.rotors[index].notch = normalizeNotches(value, this.rotors[index].notch);
      return;
    }
    this.rotors[index][field] = ((Math.trunc(Number(value) || 0) % N) + N) % N;
  }

  setRotors(rotors) {
    this.rotors = normalizeRotorConfig(rotors);
    this.rotorBases = this.rotors.map((rotor) => permutationFromWiring(rotor.wiring));
  }

  setPairingWiring(wiring) {
    const pairing = createPairing(permutationFromWiring(wiring));
    this.pairing = pairing;
    this.B = pairingMatrix(pairing);
  }

  getPairingWiring() {
    return permutationToWiring(this.pairing);
  }

  forward(dataOptions = {}) {
    const data = prepareTrainingData(dataOptions);
    const sinkhornCache = sinkhornForward(this.A, this.temperature, this.sinkhornSteps);
    const length = data.lossMode === 'bigram' ? data.inputIndices.length : data.positions.length;
    const stepper = createStepper(this.rotors, this.doubleStep);
    const positions = stepper.positions(length);
    const outputs = [];
    const cores = [];
    for (let time = 0; time < length; time += 1) {
      const U = buildU(positions[time], this.rotorBases);
      const UInverse = inversePermutation(U);
      const inputIndex = data.lossMode === 'bigram' ? data.inputIndices[time] : data.inputIndices[data.positions[time]];
      const core = applySymmetricCore(sinkhornCache.S, this.pairing, U, UInverse, inputIndex);
      outputs.push(core.output);
      cores.push({ ...core, U, UInverse, inputIndex, position: positions[time] });
    }
    return { data, sinkhornCache, positions, outputs, cores };
  }

  lossAndGrad(dataOptions = {}) {
    const forward = this.forward(dataOptions);
    const { data, outputs, sinkhornCache } = forward;
    const gradS = new Float64Array(SIZE);
    let loss = 0;
    let matchLoss = 0;
    let bigramLoss = 0;

    if (data.lossMode === 'bigram') {
      const result = bigramLossAndOutputGradients(outputs, BIGRAM_LOG_PROBS);
      bigramLoss = result.loss;
      loss += bigramLoss;
      for (let time = 0; time < outputs.length; time += 1) {
        addSGradientForExample(
          sinkhornCache.S,
          this.pairing,
          forward.cores[time].U,
          forward.cores[time].UInverse,
          forward.cores[time].inputIndex,
          result.gradients[time],
          forward.cores[time].afterInverseU,
          gradS,
        );
      }
    } else if (data.validCount > 0) {
      const denominator = data.validCount;
      for (let time = 0; time < outputs.length; time += 1) {
        const target = data.targetIndices[time];
        if (target < 0) continue;
        const probability = outputs[time][target];
        const logArgument = probability + EPSILON;
        matchLoss -= Math.log(logArgument) / denominator;
        const upstream = new Float64Array(N);
        upstream[target] = -1 / (logArgument * denominator);
        addSGradientForExample(
          sinkhornCache.S,
          this.pairing,
          forward.cores[time].U,
          forward.cores[time].UInverse,
          forward.cores[time].inputIndex,
          upstream,
          forward.cores[time].afterInverseU,
          gradS,
        );
      }
      loss += matchLoss;
    }

    let discretePenalty = 0;
    let tracePenalty = 0;
    let trace = 0;
    for (let row = 0; row < N; row += 1) {
      trace += sinkhornCache.S[matrixIndex(row, row)];
      for (let column = 0; column < N; column += 1) {
        const index = matrixIndex(row, column);
        const value = sinkhornCache.S[index];
        discretePenalty += value * (1 - value);
        gradS[index] += this.lambdaDisc * (1 - 2 * value);
      }
    }
    discretePenalty *= this.lambdaDisc;
    tracePenalty = this.lambdaTrace * (trace - this.traceTarget) ** 2;
    for (let row = 0; row < N; row += 1) gradS[matrixIndex(row, row)] += 2 * this.lambdaTrace * (trace - this.traceTarget);
    loss += discretePenalty + tracePenalty;

    const gradA = sinkhornBackward(sinkhornCache, gradS);
    const rawGradientNorm = Math.hypot(...gradA);
    let gradientScale = 1;
    if (this.gradClip > 0 && rawGradientNorm > this.gradClip) gradientScale = this.gradClip / rawGradientNorm;
    if (gradientScale !== 1) for (let index = 0; index < SIZE; index += 1) gradA[index] *= gradientScale;

    const M = this.matrixAt(sinkhornCache.S, 0);
    const invariants = this.checkInvariants(sinkhornCache.S, M);
    return {
      ...forward,
      S: sinkhornCache.S,
      M,
      loss,
      matchLoss,
      bigramLoss,
      discretePenalty,
      tracePenalty,
      trace,
      gradA,
      gradientNorm: Math.hypot(...gradA),
      rawGradientNorm,
      gradientScale,
      temperature: this.temperature,
      invariants,
    };
  }

  step(dataOptions = {}) {
    const result = this.lossAndGrad(dataOptions);
    this.optimizerStep += 1;
    const beta1Correction = 1 - this.beta1 ** this.optimizerStep;
    const beta2Correction = 1 - this.beta2 ** this.optimizerStep;
    for (let index = 0; index < SIZE; index += 1) {
      const gradient = result.gradA[index];
      this.m[index] = this.beta1 * this.m[index] + (1 - this.beta1) * gradient;
      this.v[index] = this.beta2 * this.v[index] + (1 - this.beta2) * gradient * gradient;
      const firstMoment = this.m[index] / beta1Correction;
      const secondMoment = this.v[index] / beta2Correction;
      this.A[index] -= this.learningRate * firstMoment / (Math.sqrt(secondMoment) + this.adamEpsilon);
    }
    this.totalUpdates += 1;
    return result;
  }

  matrixAt(S, time = 0) {
    const stepper = createStepper(this.rotors, this.doubleStep);
    const positions = stepper.positions(Math.max(1, time + 1));
    const U = buildU(positions[time] || positions[0], this.rotorBases);
    const matrix = new Float64Array(SIZE);
    for (let column = 0; column < N; column += 1) {
      const core = applySymmetricCore(S, this.pairing, U, inversePermutation(U), column);
      for (let row = 0; row < N; row += 1) matrix[matrixIndex(row, column)] = core.output[row];
    }
    return matrix;
  }

  checkInvariants(S, M = null) {
    let symmetry = 0;
    let rowResidual = 0;
    let columnResidual = 0;
    let diagonal = 0;
    for (let row = 0; row < N; row += 1) {
      let rowSum = 0;
      let columnSum = 0;
      for (let column = 0; column < N; column += 1) {
        const value = S[matrixIndex(row, column)];
        rowSum += value;
        columnSum += S[matrixIndex(column, row)];
        symmetry = Math.max(symmetry, Math.abs(value - S[matrixIndex(column, row)]));
      }
      rowResidual = Math.max(rowResidual, Math.abs(rowSum - 1));
      columnResidual = Math.max(columnResidual, Math.abs(columnSum - 1));
      diagonal = Math.max(diagonal, Math.abs(S[matrixIndex(row, row)]));
    }
    let involution = NaN;
    let matrixDiagonal = NaN;
    if (M) {
      involution = 0;
      matrixDiagonal = 0;
      for (let row = 0; row < N; row += 1) {
        matrixDiagonal = Math.max(matrixDiagonal, Math.abs(M[matrixIndex(row, row)]));
        for (let column = 0; column < N; column += 1) {
          let product = 0;
          for (let inner = 0; inner < N; inner += 1) product += M[matrixIndex(row, inner)] * M[matrixIndex(inner, column)];
          const expected = row === column ? 1 : 0;
          involution = Math.max(involution, Math.abs(product - expected));
        }
      }
    }
    return { symmetry, rowResidual, columnResidual, diagonal, involution, matrixDiagonal };
  }
}

export function createDefaultModel(options = {}) {
  return new DifferentiablePermutationModel(options);
}

export { EPSILON, SIZE, effectiveShift, maxArrayAbs };
