// Portable, little-endian tensor storage from the unmodified core release.
// Pin the entire file before reading any offsets. No pickle interpreter.
const coreHash = '327f24df685a779f7c99e217929dded4f01c1d75894bd274c1ba8529c40b7e1f'

export async function sha256(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(hash, b => b.toString(16).padStart(2, '0')).join('')
}

export async function open(buffer) {
  if (buffer.byteLength !== 7150252 || await sha256(buffer) !== coreHash) {
    throw Error('核心权重校验失败')
  }
  const file = new DataView(buffer)
  const u16 = i => file.getUint16(i, true)
  const u32 = i => file.getUint32(i, true)
  const text = new TextDecoder()
  const entries = new Map()
  // Only the verified ZIP_STORED archive, with no archive comment.
  const end = buffer.byteLength - 22
  let cursor = u32(end + 16)
  for (let n = u16(end + 10); n > 0; n--) {
    const length = u16(cursor + 28)
    const path = text.decode(new Uint8Array(buffer, cursor + 46, length))
    const local = u32(cursor + 42)
    const start = local + 30 + u16(local + 26) + u16(local + 28)
    if (u32(cursor) !== 0x02014b50 || u16(cursor + 10) !== 0) throw Error('权重目录无效')
    entries.set(path, new Uint8Array(buffer, start, u32(cursor + 24)))
    cursor += 46 + length + u16(cursor + 30) + u16(cursor + 32)
  }
  const meta = JSON.parse(text.decode(entries.get('transformer6502_core/portable.json')))
  if (meta.format !== 'transformer6502.core.v1') throw Error('权重格式无效')
  const weights = Object.create(null)
  for (const [name, spec] of Object.entries(meta.index)) {
    const data = entries.get(spec.storage)
    const type = spec.dtype === 'd' ? Float64Array : Float32Array
    const count = spec.shape.reduce((a,b) => a*b)
    if (count * type.BYTES_PER_ELEMENT !== data.length) throw Error('张量尺寸无效')
    weights[name] = new type(buffer, data.byteOffset, count)
  }
  return weights
}

// x * Phi(x), via the positive-term series for exp(x²/2) * erf(x/sqrt(2)).
// Past 8.5 sigma the omitted tail is below 1e-16. No tanh approximation.
function gelu(x) {
  const z = x * x
  if (z > 72.25) return Math.max(0, x)
  let term = x, sum = x
  for (let k = 3; k < 301; k += 2) {
    term *= z / k
    const next = sum + term
    if (next === sum) break
    sum = next
  }
  return x * (0.5 + 0.3989422804014327 * Math.exp(-0.5 * z) * sum)
}

function linear(w, b, input, output) {
  let k = 0
  for (let i = 0; i < output.length; i++) {
    let a = 0, c = 0, d = 0, e = 0
    for (let j = 0; j < input.length; j += 4) {
      a += w[k++] * input[j]
      c += w[k++] * input[j+1]
      d += w[k++] * input[j+2]
      e += w[k++] * input[j+3]
    }
    output[i] = (a+c) + (d+e) + b[i]
  }
}

function normalize(w, b, x, y) {
  let mean = 0, ss = 0
  for (let i = 0; i < 512; i++) mean += x[i]
  mean /= 512
  for (let i = 0; i < 512; i++) {
    y[i] = x[i] - mean
    ss += y[i] * y[i]
  }
  const scale = 1 / Math.sqrt(ss / 512 + 1e-5)
  for (let i = 0; i < 512; i++) y[i] = y[i] * scale * w[i] + b[i]
}

// Acceleration is optional. Each instance owns a private copy of the six
// FP32 matrices. Keep the same reduction order as linear(), including bias.
const accelerators = new WeakMap()
export async function accelerate(weights, binary) {
  if (typeof WebAssembly === 'undefined' || !WebAssembly.validate(binary)) return false
  const {instance} = await WebAssembly.instantiate(binary)
  const kernel = instance.exports, buffer = kernel.memory.buffer
  const input = new Float64Array(buffer,kernel.input(),512)
  const output = new Float64Array(buffer,kernel.output(),512)
  const layers = new Map()
  for (let i = 0; i < 6; i++) {
    const key = 'ffn.blocks.' + (i >> 1) + '.fc' + (1 + i%2)
    const bias = weights[key + '.bias']
    new Float32Array(buffer,kernel.matrices() + i*512*512*4,512*512).set(weights[key + '.weight'])
    layers.set(key,(x,y) => {
      input.set(x)
      kernel.multiply(i)
      for (let j = 0; j < 512; j++) y[j] = output[j] + bias[j]
    })
  }
  accelerators.set(weights,layers)
  return true
}

// All buffers are reused within a single machine. Inputs are signed bits.
export function makeFFN(weights) {
  const layer = (name, fn = linear) => {
    const key = 'ffn.' + name
    const w = weights[key + '.weight'], b = weights[key + '.bias']
    return accelerators.get(weights)?.get(key) ?? ((x,y) => fn(w,b,x,y))
  }
  const inp = layer('inp'), norm = layer('norm', normalize), out = layer('out')
  const blocks = [0,1,2].map(i => {
    const key = 'blocks.' + i + '.'
    return [layer(key + 'norm',normalize), layer(key + 'fc1'), layer(key + 'fc2')]
  })
  const x = new Float64Array(512), y = new Float64Array(512), h = new Float64Array(512)
  const logits = new Float64Array(119)
  return bits => {
    inp(bits, x)
    for (const [ln, fc1, fc2] of blocks) {
      ln(x,y)
      fc1(y,h)
      for (let j = 0; j < 512; j++) h[j] = gelu(h[j])
      fc2(h,y)
      for (let j = 0; j < 512; j++) x[j] += y[j]
    }
    norm(x,y)
    out(y,logits)
    return logits
  }
}

// Scalar Beam: feed back raw intensity, clamp only the final RGB values.
// Uint8ClampedArray rounds ties to even, as does Python round().
export function render(weights, grid) {
  const glyphs = weights['glyphs.embedding.weight'], noise = weights.beam_noise
  const wi = weights['beam.cell.weight_ih'], bi = weights['beam.cell.bias_ih']
  const wh = weights['beam.cell.weight_hh'], bh = weights['beam.cell.bias_hh']
  const wo = weights['beam.readout.weight'], bo = weights['beam.readout.bias'][0]
  const rgb = new Uint8ClampedArray(320 * 200 * 3)
  const above = new Float64Array(320), state = new Float64Array(40)
  const input = new Float64Array(120), recurrent = new Float64Array(120)
  for (let y = 0; y < 200; y++) {
    state.fill(0)
    let left = 0
    const phase = y % 2 ? -1 : 1
    for (let x = 0; x < 320; x++) {
      const p = y*320 + x
      const code = grid[(y >> 3)*40 + (x >> 3)]
      const dot = glyphs[code*64 + (y%8)*8 + x%8]
      for (let i = 0; i < 120; i++) {
        const k = i*5
        input[i] = dot*wi[k] + left*wi[k+1] + above[x]*wi[k+2] + phase*wi[k+3] + noise[p]*wi[k+4] + bi[i]
      }
      linear(wh,bh,state,recurrent)
      let signal = bo
      for (let i = 0; i < 40; i++) {
        const reset = 1 / (1 + Math.exp(-input[i] - recurrent[i]))
        const update = 1 / (1 + Math.exp(-input[i+40] - recurrent[i+40]))
        const target = Math.tanh(input[i+80] + reset*recurrent[i+80])
        state[i] = target + update*(state[i]-target)
        signal += wo[i]*state[i]
      }
      left = above[x] = signal
      const light = Math.max(0, Math.min(1,signal))
      rgb[3*p] = light * .22 * 255
      rgb[3*p+1] = light * 255
      rgb[3*p+2] = light * .46 * 255
    }
  }
  return rgb
}
