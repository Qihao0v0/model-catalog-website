import { assetURL, el } from './ui.js'

// One task per independent model operation. Loading and inference can both be retried.
function taskFactory(area, status, failedLoad) {
  return ({ load, run }) => {
    let engine
    let loaded = false
    return async function execute() {
      if (area.getAttribute('aria-busy') === 'true') return
      area.setAttribute('aria-busy', 'true')
      const focus = document.activeElement
      try {
        if (!loaded) {
          status.replaceChildren('加载中…')
          area.inert = true
          engine = await load()
          loaded = true
        }
        status.replaceChildren('运行中…')
        const result = run(engine)
        if (result?.then) {
          area.inert = true
          await result
        }
        status.replaceChildren()
      } catch (error) {
        console.error(error)
        if (!loaded) failedLoad()
        const retry = el('button', { type: 'button', class: 'key' }, '重试')
        retry.onclick = execute
        status.replaceChildren(loaded ? '运行失败。' : '加载失败。', retry)
      } finally {
        area.inert = false
        area.removeAttribute('aria-busy')
        if (document.activeElement === document.body && area.contains(focus)) {
          focus.focus({ preventScroll: true })
        }
      }
    }
  }
}

export async function attachDemo(container, model, folder) {
  const root = el('div', { class: 'demo-body' })
  const status = el('div', { class: 'status', role: 'status', 'aria-live': 'polite' })
  container.replaceChildren(root, status)
  let attempt = 0
  const asset = path => {
    const url = assetURL(folder, path)
    // Failed module requests can remain in the browser's module map.
    if (attempt && url.origin === location.origin && /\.m?js$/.test(url.pathname)) {
      url.searchParams.set('retry', attempt)
    }
    return url
  }
  try {
    const { mount } = await import(asset('demo.js'))
    await mount({ root, model, asset, createTask: taskFactory(root, status, () => { attempt++ }) })
  } catch (error) {
    console.error(error)
    const retry = el('button', { type: 'button', class: 'key' }, '重试')
    retry.onclick = () => location.reload()
    root.replaceChildren()
    status.replaceChildren('演示加载失败。', retry)
  }
}
