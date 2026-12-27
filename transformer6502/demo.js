export function mount({root, model, asset, createTask}) {
  root.innerHTML = '<form novalidate>' +
    '<fieldset><label>程序<select name="mode">' +
    '<option value="screen">字符显存</option><option value="card0">card0</option>' +
    '<option value="collapseos">Collapse OS</option><option value="local">本地 BIN</option>' +
    '</select></label>' +
    '<label data-screen>ASCII 文本<input name="text" value="6502" maxlength="40" autocomplete="off"></label>' +
    '<div data-local hidden><label>镜像<input name="file" type="file" accept=".bin"></label>' +
    '<label class="check"><input name="manual" type="checkbox">指定地址（十六进制）</label>' +
    '<div class="addresses" hidden>' +
    '<label>加载地址<input name="base" value="8000" maxlength="4"></label>' +
    '<label>入口地址<input name="entry" value="8000" maxlength="4"></label>' +
    '<label>停止地址<input name="stop" maxlength="4"></label>' +
    '<label>串口<select name="uart"><option value="none">无</option>' +
    '<option value="serial">Serial</option><option value="apple1">Apple-1</option></select></label>' +
    '</div></div>' +
    '<div class="rx" hidden><label>串口输入<input name="rx" maxlength="256" autocomplete="off"></label>' +
    '<label class="check"><input type="checkbox" name="cr">附加回车</label></div>' +
    '</fieldset><div class="controls">' +
    '<button type="submit" class="action">运行</button>' +
    '<button type="button" class="key" data-reset hidden>重新启动</button>' +
    '<button type="button" class="key" data-stop hidden>停止</button>' +
    '<span class="counts"></span></div></form>' +
    '<output aria-live="polite"></output>' +
    '<canvas width="320" height="200" role="img" aria-label="Beam 显示器" hidden></canvas>' +
    '<pre aria-label="串口输出" tabindex="0" hidden></pre>'
  const find = selector => root.querySelector(selector)
  const form = find('form'), fields = form.elements
  const mode = fields.mode, status = find('output'), canvas = find('canvas'), tx = find('pre')
  const run = find('[type=submit]'), stop = find('[data-stop]'), reset = find('[data-reset]')
  const counts = find('.counts')
  let worker, execute, busy = false, waiting = false

  function controls(active, paused = false) {
    busy = active
    waiting = paused
    find('fieldset').disabled = active
    for (const field of [mode,fields.file,fields.manual,fields.base,fields.entry,fields.stop,fields.uart]) {
      field.disabled = paused
    }
    run.hidden = active
    run.textContent = paused ? '发送' : '运行'
    stop.hidden = !active
    reset.hidden = !paused
  }
  function clear() {
    status.value = counts.textContent = tx.textContent = ''
    canvas.hidden = tx.hidden = true
    canvas.getContext('2d').clearRect(0,0,320,200)
    canvas.setAttribute('aria-label','Beam 显示器')
  }
  function configure() {
    clear()
    const local = mode.value === 'local'
    find('[data-local]').hidden = !local
    find('[data-screen]').hidden = mode.value !== 'screen'
    find('.addresses').hidden = !fields.manual.checked
    find('.rx').hidden = mode.value !== 'collapseos' && !local
    fields.rx.value = mode.value === 'collapseos' ? '1 2 + .' : ''
    fields.cr.checked = mode.value === 'collapseos'
  }
  mode.onchange = configure
  fields.manual.onchange = () => { find('.addresses').hidden = !fields.manual.checked }
  fields.file.onchange = clear
  fields.text.oninput = clear

  function address(field) {
    if (!/^[0-9a-f]{1,4}$/i.test(field.value)) throw Error('请输入 1 至 4 位十六进制地址')
    return parseInt(field.value,16)
  }

  function input() {
    const kind = mode.value
    const rx = find('.rx').hidden ? '' : fields.rx.value + (fields.cr.checked ? '\r' : '')
    if (/[^\x00-\x7f]/.test(rx)) throw Error('串口仅支持 ASCII')
    if (waiting && !rx) throw Error('请输入串口数据')
    if (waiting) return {resume:true,rx}
    if (kind === 'screen') {
      const text = fields.text.value
      if (!/^[\x20-\x7e]{1,40}$/.test(text)) throw Error('请输入 1 至 40 个可打印 ASCII 字符')
      return {mode:kind,text,rx}
    }
    if (kind !== 'local') return {mode:kind,rx,url:asset('examples/' + kind + '.bin').href}
    const file = fields.file.files[0]
    if (!file || !file.size || file.size > 65536) throw Error('请选择 1 至 65536 字节的 BIN')
    const layout = fields.manual.checked ? {
      base:address(fields.base),entry:address(fields.entry),
      stop:fields.stop.value ? address(fields.stop) : null,uart:fields.uart.value
    } : null
    return {mode:kind,rx,file,layout,monitor:asset('examples/osi_monitor.bin').href}
  }

  function dispose() {
    worker?.terminate()
    worker = undefined
    controls(false)
    bind()
  }
  function fail(message) {
    dispose()
    clear()
    status.value = message
  }
  function receive({data}) {
    if (data.type === 'error') return fail(data.message)
    counts.textContent = data.tokens.toLocaleString() + ' 微步'
    tx.textContent = data.tx.replace(/\r\n?|\n\r/g,'\n')
    tx.hidden = !data.tx
    tx.scrollTop = tx.scrollHeight
    if (!data.rgb) return
    const rgba = new ImageData(320,200)
    for (let i = 0, j = 0; i < data.rgb.length; i += 3, j += 4) {
      rgba.data[j] = data.rgb[i]
      rgba.data[j+1] = data.rgb[i+1]
      rgba.data[j+2] = data.rgb[i+2]
      rgba.data[j+3] = 255
    }
    canvas.getContext('2d').putImageData(rgba,0,0)
    const rows = []
    for (let y = 0; y < 25; y++) {
      const row = data.grid.slice(y*40,y*40+40).map(v => v & 127)
      rows.push(String.fromCharCode(...row).replace(/[^\x20-\x7e]/g,' ').trimEnd())
    }
    canvas.setAttribute('aria-label','Beam 显示器 ' + rows.join('\n').trim())
    canvas.hidden = false
    if (data.type !== 'result') return
    controls(false,data.stopped === 'waiting_input')
    status.value = waiting ? '等待输入' : data.stopped === 'stop_pc' ? '已完成' : '已达指令上限'
    if (waiting) {
      fields.rx.value = ''
      fields.rx.focus({preventScroll:true})
    }
  }

  async function load() {
    const response = await fetch(asset(model.weights[0].path))
    if (!response.ok) throw Error('权重加载失败')
    const weights = await response.arrayBuffer()
    const engine = new Worker(asset('inference/worker.mjs'),{type:'module'})
    try {
      await new Promise((resolve,reject) => {
        engine.onerror = () => reject(Error('推理模块加载失败'))
        engine.onmessage = ({data}) => data.type === 'ready' ? resolve() : reject(Error(data.message))
        engine.postMessage({weights},[weights])
      })
    } catch (error) {
      engine.terminate()
      throw error
    }
    worker = engine
    engine.onmessage = receive
    engine.onerror = () => fail('运行失败，请重新运行')
    return engine
  }

  // The worker streams progress after dispatch. Keep Stop outside the busy
  // fieldset and release the worker on cancellation, page exit or failure.
  function bind() {
    execute = createTask({load,run(engine) {
      try {
        const job = input()
        if (!waiting) clear()
        canvas.hidden = false
        controls(true)
        status.value = '运行中…'
        engine.postMessage(job)
      } catch (error) {
        controls(false,waiting)
        status.value = error.message
      }
    }})
  }
  form.onsubmit = event => {
    event.preventDefault()
    if (busy) return
    try { input() } catch (error) { status.value = error.message; return }
    execute()
  }
  stop.onclick = () => {
    dispose()
    status.value = '已停止'
    run.focus()
  }
  reset.onclick = () => {
    controls(false)
    configure()
    form.requestSubmit()
  }
  window.addEventListener('pagehide',() => { dispose(); clear() })
  configure()
  bind()
}
