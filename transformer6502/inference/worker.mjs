import { open, render, sha256, accelerate } from './network.mjs'
import { Machine, cardFor, screenProgram } from './machine.mjs'

let weights, cpu

async function fetchBytes(url) {
  const res = await fetch(url)
  if (!res.ok) throw Error('镜像加载失败')
  return new Uint8Array(await res.arrayBuffer())
}

async function boot(job) {
  if (job.mode === 'screen') return cardFor(screenProgram(job.text))
  if (job.mode === 'local') {
    const bytes = new Uint8Array(await job.file.arrayBuffer())
    const basic = !job.layout && await sha256(bytes) === '3fbb052d13d376cc8b7d2d72a45f386deafa88a5bc0fa1a74d6b69b2352f14c3'
    const monitor = basic ? await fetchBytes(job.monitor) : undefined
    return cardFor({bytes,layout:job.layout,monitor})
  }
  return cardFor({bytes:await fetchBytes(job.url)})
}

self.onmessage = async ({data}) => {
  try {
    if (data.weights) {
      weights = await open(data.weights)
      let simd = false
      if (typeof WebAssembly !== 'undefined') {
        try {
          const res = await fetch(new URL('./linear.wasm',import.meta.url))
          if (res.ok) simd = await accelerate(weights,await res.arrayBuffer())
        } catch {
          // The same FP64 computation is available in JS on restricted hosts.
        }
      }
      postMessage({type:'ready',simd})
      return
    }
    if (data.resume) {
      if (!cpu?.waiting) throw Error('程序未等待输入')
    } else {
      cpu = new Machine(weights,await boot(data))
    }
    let previous, nextFrame = 0
    const result = cpu.execute(data.rx,(tokens,instructions,tx) => {
      const message = {type:'progress',tokens,instructions,tx:tx.slice(-1200)}
      if (performance.now() >= nextFrame) {
        const grid = cpu.displayGrid()
        if (!previous || grid.some((v,i) => v !== previous[i])) {
          previous = grid
          const rgb = render(weights,grid)
          postMessage({...message,grid,rgb},[rgb.buffer])
          nextFrame = performance.now()+500
          return
        }
        nextFrame = performance.now()+500
      }
      postMessage(message)
    })
    postMessage({type:'result',...result},[result.rgb.buffer,result.grid.buffer])
    if (!cpu.waiting) cpu = null
  } catch (error) {
    cpu = null
    postMessage({type:'error',message:error.message})
  }
}
