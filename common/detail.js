import { base, bytes, download, el, frame, json, pageError, ready, registry, tableHead, tag } from './ui.js'
import { fileName, specRows } from './specs.js'
import { attachDemo } from './demo.js'

const folder = new URL('./', location.href)
const dir = folder.pathname.split('/').at(-2)
const blank = dir === '_template'

function specs(model) {
  const rows = specRows(model, blank).map(({ key, label, value }) => {
    let data = value
    if (key === 'id' && value) data = tag(value)
    if (key === 'parameters' && value !== '') data = value.toLocaleString('en-US')
    return el('tr', { 'data-field': key },
      el('th', { scope: 'row' }, label), el('td', {}, data))
  })
  return el('section', { class: 'specifications' }, el('h2', {}, '模型规格'), el('table', { class: 'ledger specs', 'aria-label': '模型规格' },
      el('colgroup', {}, el('col'), el('col')),
      el('tbody', { id: 'specs' }, ...rows)))
}

function downloadTable(items, weights = false) {
  const name = weights ? '权重下载' : '配套文件'
  const labels = weights ? ['文件名', '格式', '精度', '大小', '操作'] : ['文件名', '格式', '大小', '操作']
  const body = el('tbody')
  for (const file of items) {
    body.append(el('tr', {},
      el('td', {}, fileName(file.path),
        file.license ? el('small', { class: 'license' }, file.license) : null),
      el('td', {}, file.format ? tag(file.format, weights ? 'weight-tag' : 'file-tag') : null),
      weights ? el('td', {}, file.precision) : null,
      el('td', { class: 'num' }, bytes(file.bytes)),
      el('td', {}, download(folder, file, '下载 ↓', weights ? 'action' : ''))))
  }
  if (!items.length) body.append(el('tr', {}, el('td', { colspan: labels.length }, blank ? '' : '暂无')))
  return el('section', { id: weights ? 'weights' : 'files' }, el('h2', {}, name),
    el('table', { class: 'ledger downloads', 'aria-label': name }, tableHead(labels), body))
}

async function main() {
  const [site, model] = await Promise.all([json(new URL('catalog.json', base)), json(new URL('model.json', folder))])
  const preview = Boolean(model.id?.startsWith('EX-'))
  const home = preview && site.models.length ? new URL('?preview', base) : base
  const links = [['模型目录', home], ['在线演示', '#demo'], ['模型规格', '#specs'], ['权重下载', '#weights']]
  const dirs = preview && !site.preview ? [] : await registry(site, preview).catch(error => {
    console.error(error)
    return []
  })
  const index = dirs.indexOf(dir)
  if (index >= 0 && dirs.length > 1) {
    const sibling = offset => new URL(`${dirs[(index + offset + dirs.length) % dirs.length]}/`, base)
    if (dirs.length > 2) links.push(['上一模型', sibling(-1)])
    links.push(['下一模型', sibling(1)])
  }
  frame(site, links, { preview, id: model.id })
  document.title = [model.id, model.name, site.siteName].filter(Boolean).join(' ')
  const demo = el('section', { id: 'demo', 'aria-label': '在线演示' })
  const aside = el('div', { class: 'resources' }, downloadTable(model.weights, true))
  if (model.files.length) aside.append(downloadTable(model.files))

  document.querySelector('main').replaceChildren(
    el('h2', { class: 'category-line' }, el('a', { href: home }, site.catalogName), el('span', {}, model.category)),
    el('section', { class: 'record' },
      el('div', { class: 'identity' }, tag(preview ? '开发示例' : '模型', 'model-tag'),
        model.id ? tag(model.id) : null, el('h1', {}, model.name)),
      demo),
    el('div', { class: 'detail-grid' }, specs(model), aside),
    el('div', { class: 'return' }, el('a', { href: home, class: 'key' }, '← 返回模型目录')))
  ready()
  if (!blank) await attachDemo(demo, model, folder)
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView()
}

main().catch(pageError)
