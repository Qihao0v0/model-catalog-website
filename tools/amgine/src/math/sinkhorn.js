import { N } from './perm.js';

const SIZE = N * N;

function asMatrixArray(value) {
  if (!value || value.length !== SIZE) throw new Error(`矩阵必须包含 ${SIZE} 个元素`);
  return value;
}

function normalizeRows(input) {
  const output = new Float64Array(SIZE);
  for (let row = 0; row < N; row += 1) {
    let sum = 0;
    const offset = row * N;
    for (let column = 0; column < N; column += 1) sum += input[offset + column];
    const safeSum = sum > Number.EPSILON ? sum : Number.EPSILON;
    for (let column = 0; column < N; column += 1) output[offset + column] = input[offset + column] / safeSum;
  }
  return output;
}

function normalizeColumns(input) {
  const output = new Float64Array(SIZE);
  const sums = new Float64Array(N);
  for (let row = 0; row < N; row += 1) {
    const offset = row * N;
    for (let column = 0; column < N; column += 1) sums[column] += input[offset + column];
  }
  for (let row = 0; row < N; row += 1) {
    const offset = row * N;
    for (let column = 0; column < N; column += 1) {
      const safeSum = sums[column] > Number.EPSILON ? sums[column] : Number.EPSILON;
      output[offset + column] = input[offset + column] / safeSum;
    }
  }
  return output;
}

function reverseRows(gradOutput, input, output) {
  const gradInput = new Float64Array(SIZE);
  for (let row = 0; row < N; row += 1) {
    const offset = row * N;
    let dot = 0;
    let sum = 0;
    for (let column = 0; column < N; column += 1) {
      dot += gradOutput[offset + column] * output[offset + column];
      sum += input[offset + column];
    }
    const safeSum = sum > Number.EPSILON ? sum : Number.EPSILON;
    for (let column = 0; column < N; column += 1) {
      gradInput[offset + column] = (gradOutput[offset + column] - dot) / safeSum;
    }
  }
  return gradInput;
}

function reverseColumns(gradOutput, input, output) {
  const gradInput = new Float64Array(SIZE);
  const dots = new Float64Array(N);
  const sums = new Float64Array(N);
  for (let row = 0; row < N; row += 1) {
    const offset = row * N;
    for (let column = 0; column < N; column += 1) {
      dots[column] += gradOutput[offset + column] * output[offset + column];
      sums[column] += input[offset + column];
    }
  }
  for (let row = 0; row < N; row += 1) {
    const offset = row * N;
    for (let column = 0; column < N; column += 1) {
      const safeSum = sums[column] > Number.EPSILON ? sums[column] : Number.EPSILON;
      gradInput[offset + column] = (gradOutput[offset + column] - dots[column]) / safeSum;
    }
  }
  return gradInput;
}

function symmetrize(input) {
  const output = new Float64Array(SIZE);
  for (let row = 0; row < N; row += 1) {
    for (let column = 0; column < N; column += 1) {
      output[row * N + column] = 0.5 * (input[row * N + column] + input[column * N + row]);
    }
  }
  return output;
}

/**
 * Forward pass for Z = (A + A^T)/2, stabilized K, and alternating
 * row/column Sinkhorn normalization. The final symmetrization keeps the
 * learnable layer symmetric while retaining the finite-step approximation.
 */
export function sinkhornForward(A, tau = 1, steps = 12) {
  asMatrixArray(A);
  const temperature = Math.max(Number(tau) || 1, 1e-8);
  const count = Math.max(1, Math.trunc(Number(steps) || 1));
  const Z = new Float64Array(SIZE);
  let maxValue = -Infinity;
  let maxIndex = 0;
  for (let row = 0; row < N; row += 1) {
    for (let column = 0; column < N; column += 1) {
      const index = row * N + column;
      const value = 0.5 * (A[index] + A[column * N + row]);
      Z[index] = value;
      if (value > maxValue) {
        maxValue = value;
        maxIndex = index;
      }
    }
  }

  const K = new Float64Array(SIZE);
  for (let index = 0; index < SIZE; index += 1) K[index] = Math.exp((Z[index] - maxValue) / temperature);

  const iterations = [];
  let current = K;
  for (let iteration = 0; iteration < count; iteration += 1) {
    const rowOutput = normalizeRows(current);
    const colOutput = normalizeColumns(rowOutput);
    iterations.push({ rowInput: current, rowOutput, colOutput });
    current = colOutput;
  }
  const S = symmetrize(current);
  return {
    S,
    Z,
    K,
    maxValue,
    maxIndex,
    tau: temperature,
    steps: count,
    iterations,
  };
}

/** Exact reverse pass through the recorded normalization operations. */
export function sinkhornBackward(cache, gradS) {
  asMatrixArray(gradS);
  let gradCurrent = new Float64Array(SIZE);
  for (let row = 0; row < N; row += 1) {
    for (let column = 0; column < N; column += 1) {
      const index = row * N + column;
      gradCurrent[index] = 0.5 * (gradS[index] + gradS[column * N + row]);
    }
  }

  for (let iteration = cache.iterations.length - 1; iteration >= 0; iteration -= 1) {
    const current = cache.iterations[iteration];
    gradCurrent = reverseColumns(gradCurrent, current.rowOutput, current.colOutput);
    gradCurrent = reverseRows(gradCurrent, current.rowInput, current.rowOutput);
  }

  const gradZ = new Float64Array(SIZE);
  let maxGradient = 0;
  for (let index = 0; index < SIZE; index += 1) {
    const value = gradCurrent[index] * cache.K[index] / cache.tau;
    gradZ[index] = value;
    maxGradient += value;
  }
  // The stabilization subtracts the selected maximum. Ties are handled by
  // the first maximum, which is the same branch used by the forward pass.
  gradZ[cache.maxIndex] -= maxGradient;

  const gradA = new Float64Array(SIZE);
  for (let row = 0; row < N; row += 1) {
    for (let column = 0; column < N; column += 1) {
      const index = row * N + column;
      gradA[index] = 0.5 * (gradZ[index] + gradZ[column * N + row]);
    }
  }
  return gradA;
}

export function sinkhorn(A, tau = 1, steps = 12) {
  return sinkhornForward(A, tau, steps).S;
}

export function matrixRowSums(matrix) {
  asMatrixArray(matrix);
  const sums = new Float64Array(N);
  for (let row = 0; row < N; row += 1) {
    for (let column = 0; column < N; column += 1) sums[row] += matrix[row * N + column];
  }
  return sums;
}

export function matrixColumnSums(matrix) {
  asMatrixArray(matrix);
  const sums = new Float64Array(N);
  for (let row = 0; row < N; row += 1) {
    for (let column = 0; column < N; column += 1) sums[column] += matrix[row * N + column];
  }
  return sums;
}

export function maxSymmetryError(matrix) {
  asMatrixArray(matrix);
  let error = 0;
  for (let row = 0; row < N; row += 1) {
    for (let column = row + 1; column < N; column += 1) {
      error = Math.max(error, Math.abs(matrix[row * N + column] - matrix[column * N + row]));
    }
  }
  return error;
}
