import { makeFFN, render, sha256 } from './network.mjs'

// Fingerprints identify only the bus layout. All images arrive as input bytes.
const profiles = {
  '62a19561bfeca437a62812e00373efb60fd6fa196936fd00fa9e343562ff70c1': {base:0x8000, stop:0x800c, limit:1000},
  '6532ccb81eee51e6abaa231b1632392c8acd8ba3ec35030cdd20a6adc6d088bb': {base:0x8000, stop:0x8014, limit:1000},
  'fc27b7d9e0df625ece2e12d8888a363053d4aab59ee6c8dbdedcef1e87f58dc6': {base:0x200, stop:0x2b6, limit:10000},
  'dbafc845a786bc39f0c01dd2cb337d34352ef56e002ede12c745a7780d77edfe': {base:0x400, uart:'serial', limit:500000},
  'e5af0d1c4057bd8e0ef5cb069c208ff7cc0984a7dff53b12c5cf119de8cb5c25': {base:0xff00, uart:'apple1', limit:30000},
  '3fbb052d13d376cc8b7d2d72a45f386deafa88a5bc0fa1a74d6b69b2352f14c3': {base:0xa000, entry:0xbd11, uart:'serial', boot:'32768\r\r', limit:100000}
}

export function screenProgram(text) {
  if (!/^[\x20-\x7e]{1,40}$/.test(text)) throw Error('请输入 1 至 40 个可打印 ASCII 字符')
  const bytes = new Uint8Array(text.length * 5)
  const start = 0x400 + 12*40 + Math.floor((40 - text.length)/2)
  for (let i = 0; i < text.length; i++) {
    // LDA #imm; STA absolute. The processor must execute each instruction.
    bytes.set([0xa9,text.charCodeAt(i),0x8d,(start+i)&255,(start+i)>>8],i*5)
  }
  return {bytes, layout:{base:0x8000, stop:0x8000 + bytes.length}}
}

export async function cardFor({bytes, layout, monitor}) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > 65536) throw Error('镜像应为 1 至 65536 字节')
  const spec = layout ?? profiles[await sha256(bytes)]
  if (!spec) throw Error('未知镜像，请指定地址')
  const {base,entry=base,stop=null,uart='none',limit=100000,boot=''} = spec
  const address = n => Number.isInteger(n) && n >= 0 && n <= 65535
  if (!address(base) || !address(entry) || (stop !== null && !address(stop)) ||
      base + bytes.length > 65536) throw Error('地址超出 16 位范围')
  if (!['none','serial','apple1'].includes(uart) || !Number.isSafeInteger(limit) || limit < 1) throw Error('布局无效')
  const segments = [[base,bytes]]
  if (boot) {
    if (!monitor || await sha256(monitor) !== 'f59f56a6d3f2625e37f2e139d7de1f9672c292feef71c65726011131dc33a725') {
      throw Error('缺少匹配的 OSI 监控程序')
    }
    segments.push([0xffc0,monitor])
  }
  return {segments,entry,stop,uart,limit,boot}
}

// Dot product of two 16-dimensional +/-1 vectors, represented as bit sets.
function dot16(xor) {
  xor -= (xor >> 1) & 0x5555
  xor = (xor & 0x3333) + ((xor >> 2) & 0x3333)
  xor = (xor + (xor >> 4)) & 0x0f0f
  return 16 - 2*((xor + (xor >> 8)) & 31)
}

export class Attention {
  constructor(constants) {
    this.constants = constants
    this.count = this.pos = this.total = this.compactions = 0
    // Bound for write-cache with a 16384-token compaction period.
    this.keys = new Uint16Array(65536 + 16384)
    this.values = new Uint8Array(this.keys.length)
    this.bias = new Float64Array(this.keys.length)
    this.scores = new Float64Array(this.keys.length)
  }
  tick() {
    this.pos++
    if (++this.total % 16384) return
    const seen = new Set(), keep = []
    for (let i = this.count-1; i >= 0; i--) {
      const key = this.keys[i]
      if (!seen.has(key)) keep.push(i)
      seen.add(key)
    }
    this.pos = this.count = keep.length
    for (let i = 0; i < this.count; i++) {
      const old = keep.pop()
      this.keys[i] = this.keys[old]
      this.values[i] = this.values[old]
      this.bias[i] = this.constants[1]*i
    }
    this.compactions++
  }
  write(key, value) {
    this.keys[this.count] = key
    this.values[this.count] = value
    this.bias[this.count++] = this.constants[1]*this.pos
    this.tick()
  }
  read(key) {
    const [base,beta,margin] = this.constants
    const half = beta*this.pos/2, alpha = Math.max(base,half+margin)
    const prior = 15*alpha + half
    let peak = prior
    for (let i = 0; i < this.count; i++) {
      const score = alpha*dot16(key ^ this.keys[i]) + this.bias[i]
      this.scores[i] = score
      if (score > peak) peak = score
    }
    let denom = Math.exp(prior-peak), value = 0
    for (let i = 0; i < this.count; i++) {
      const diff = this.scores[i] - peak
      if (diff < -746) continue // exp underflows to exactly zero in binary64
      const weight = Math.exp(diff)
      value += weight*this.values[i]
      denom += weight
    }
    return Math.round(value/denom)
  }
}

export function terminal(tx) {
  const grid = new Uint8Array(1000).fill(32)
  let x = 0, y = 0, prev = -1
  function next() {
    x = 0
    if (y < 24) y++
    else grid.copyWithin(0,40).fill(32,960)
  }
  for (const c of tx) {
    const ch = c.charCodeAt(0) & 127
    if (ch === 10 || ch === 13) {
      if ((prev === 10 || prev === 13) && prev !== ch) {
        prev = -1
        continue
      }
      next()
    } else if (ch === 8 || ch === 127) {
      x = Math.max(0,x-1)
      grid[40*y+x] = 32
    } else if (ch === 9) x = Math.min(40,8*(1+Math.floor(x/8)))
    else if (ch >= 32 && ch <= 126) {
      if (x === 40) next()
      grid[40*y+x++] = ch
    }
    prev = ch
  }
  return grid
}

function put(bits, offset, width, value) {
  for (let i = 0; i < width; i++) bits[offset+i] = (value >> i) & 1 ? 1 : -1
}
function uint(logits, offset, width) {
  let result = 0
  for (let i = 0; i < width; i++) if (logits[offset+i] > 0) result |= 1 << i
  return result
}

export class Machine {
  constructor(weights, card) {
    this.weights = weights
    this.ffn = makeFFN(weights)
    this.card = card
    this.ram = new Attention(weights.attention)
    for (const [start,data] of card.segments) {
      for (let i = 0; i < data.length; i++) this.ram.write(start+i,data[i])
    }
    this.apple = card.uart === 'apple1'
    this.flag = this.apple ? 128 : 1
    if (card.uart !== 'none') {
      this.status = this.apple ? 0xd011 : 0xf000
      this.rx = this.apple ? 0xd010 : 0xf004
      this.txPort = this.apple ? 0xd012 : 0xf001
      this.ram.write(this.status,this.apple ? 0 : 2)
    }
    this.bits = new Float64Array(100).fill(-1)
    put(this.bits,24,8,0xfd)
    put(this.bits,32,8,0x24)
    put(this.bits,40,16,card.entry)
    this.tx = ''
    this.tokens = this.instructions = this.micro = this.waits = this.empty = 0
    this.waiting = this.halted = false
    this.budget = card.limit
  }
  inject(key) {
    const flags = this.ram.read(this.status)
    this.ram.write(this.rx,this.apple ? key|128 : key)
    this.ram.write(this.status,flags|this.flag)
    this.empty = 0
    this.waiting = false
    this.budget = this.instructions + this.card.limit
  }
  read(addr) {
    this.ram.tick()
    const value = this.ram.read(addr)
    if (addr === this.status) {
      this.empty = value & this.flag ? 0 : this.empty + 1
      if (this.empty >= 3) {
        this.waits++
        this.waiting = true
      }
    } else if (addr === this.rx) {
      const flags = this.ram.read(this.status)
      if (!(flags & this.flag)) return 0
      this.ram.write(this.status,flags & ~this.flag)
      this.empty = 0
    }
    return value
  }
  write(addr,value) {
    for (const [start,data] of this.card.segments) {
      if (addr >= start && addr < start+data.length) return this.ram.tick()
    }
    if (this.apple && (addr === this.status || addr === this.txPort+1)) {
      value &= 63
      if (addr === this.status) value |= this.ram.read(addr) & this.flag
    } else if (addr === this.status || addr === this.rx) return this.ram.tick()
    this.ram.write(addr,value)
    if (addr !== this.txPort) return
    if (this.apple) {
      this.ram.write(addr,0)
      if (!(this.ram.read(addr+1) & 4)) return
      value &= 127
    }
    this.empty = 0
    this.tx += String.fromCharCode(value)
  }
  step(trace) {
    const out = this.ffn(this.bits)
    if (trace) trace(this.bits,out)
    for (let i = 0; i < 92; i++) this.bits[i] = out[i] > 0 ? 1 : -1
    const addr = uint(out,92,16)
    const rd = out[108] > 0, wr = out[109] > 0
    if (rd && wr) throw Error('总线读写冲突')
    let din = 0
    if (rd) din = this.read(addr)
    else if (wr) this.write(addr,uint(out,110,8))
    else this.ram.tick()
    put(this.bits,92,8,din)
    this.tokens++
    if (out[118] > 0) {
      this.instructions++
      this.micro = 0
      this.halted = uint(out,40,16) === this.card.stop
    } else if (++this.micro >= 16) throw Error('单条指令超过 16 个微步')
  }
  displayGrid() {
    return this.txPort ? terminal(this.tx) : Uint8Array.from({length:1000},(_,i) => this.ram.read(0x400+i))
  }
  execute(rx = '', progress, trace) {
    if (/[^\x00-\x7f]/.test(rx)) throw Error('串口仅支持 ASCII')
    if (rx && !this.rx) throw Error('当前镜像没有串口')
    const keys = (this.tokens ? '' : this.card.boot) + rx.replace(/\r?\n/g,'\r')
    let index = 0, update = 0
    while (!this.halted && this.instructions < this.budget) {
      if (this.waiting) {
        if (index === keys.length) break
        this.inject(keys.charCodeAt(index++))
      }
      this.step(trace)
      if (progress && !(this.tokens % 32) && performance.now() >= update) {
        progress(this.tokens,this.instructions,this.tx)
        update = performance.now()+250
      }
    }
    const stopped = this.halted ? 'stop_pc' : this.waiting ? 'waiting_input' : 'instruction_limit'
    const grid = this.displayGrid()
    return {stopped,grid,tx:this.tx,tokens:this.tokens,instructions:this.instructions,
      waits:this.waits,compactions:this.ram.compactions,rgb:render(this.weights,grid)}
  }
}
