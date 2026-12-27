import { fileName, safeFile, size } from './specs.js'

export const base = new URL('../', import.meta.url)

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (value != null) node.setAttribute(key, value)
  }
  node.append(...children.filter(value => value != null))
  return node
}

export async function json(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${response.status} ${url}`)
  return response.json()
}

export async function registry(site, preview) {
  return preview ? (await json(new URL('preview/catalog.json', base))).models : site.models
}

export const tag = (text, type = '') => el('span', { class: `tag ${type}` }, text)
export const bytes = count => el('span', {
  class: 'number', title: count == null ? null : `${count.toLocaleString('en-US')} B`
}, size(count))

export function assetURL(folder, path) {
  if (!safeFile(path)) throw new Error('Invalid asset path')
  return new URL(path, folder)
}

export function download(folder, file, text = '下载', cls = '') {
  const name = fileName(file.path)
  return el('a', {
    href: assetURL(folder, file.path), download: name, class: cls,
    'aria-label': `下载 ${name}`
  }, text)
}

export function tableHead(labels) {
  return el('thead', {}, el('tr', {}, ...labels.map(label => el('th', { scope: 'col' }, label))))
}

// The spectrum is an original stepped calibration scale. Its dimensions follow the masthead.
function scale() {
  return el('span', { class: 'scale', 'aria-hidden': 'true' },
    ...['ee3826', 'ffb711', 'f8e835', '00a96b', '02a4ca', '2547aa', '982c8e', '141414',
      'ffffff', 'e3e5e6', 'cdd0d2', 'b9bbbd', 'a5a7a9', '929497', '7e8082', '696b6e',
      '545558', '404143', '2a2a2b', '171717', '237a56', '2d8494', '284e92', '633a97',
      '9a2e70', 'c22c3f', 'dd5e22', 'efa619'].map(color => el('i', { style: `background:#${color}` })))
}

export function frame(site, links, { preview = false, id } = {}) {
  const masthead = el('div', { class: 'masthead' },
    el('a', { href: base, class: 'brand' }, el('img', { src: new URL('common/mark.svg', base), alt: '' }), site.siteName),
    scale())
  const nav = el('nav', { 'aria-label': '主导航' })
  for (const [name, href] of links) nav.append(el('a', { class: 'key', href }, name))
  function markCurrent() {
    const items = [...nav.children]
    const item = items.find(link => link.href === location.href) ??
      items.find(link => link.hash === '#top') ?? items.find(link => link.hash === '#demo') ?? items[0]
    for (const link of items) link.removeAttribute('aria-current')
    item?.setAttribute('aria-current', 'location')
  }
  addEventListener('hashchange', markCurrent)
  markCurrent()
  document.querySelector('header').replaceChildren(masthead, nav)

  const foot = el('div', { class: 'foot-links' }, el('a', { href: base }, site.siteName))
  if (site.preview && site.models.length) {
    foot.append(el('a', { href: new URL('?preview', base) }, '开发示例'))
  }
  const top = el('a', { href: '#top', class: 'tag top-link' }, '返回顶部 ↑')
  document.querySelector('footer').replaceChildren(foot,
    el('div', { class: 'foot-actions' }, id ? el('a', {
      class: 'tag metadata', href: './model.json', download: 'model.json', 'aria-label': '下载模型元数据'
    }, 'model.json') : null, top))
  document.body.classList.toggle('preview', preview)
}

export function ready() {
  document.querySelector('main').removeAttribute('aria-busy')
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView()
}

export function pageError(error) {
  console.error(error)
  const retry = el('button', { type: 'button', class: 'key' }, '重试')
  retry.onclick = () => location.reload()
  document.querySelector('main').replaceChildren(el('p', { role: 'alert' }, '页面加载失败。'), retry)
  ready()
}
