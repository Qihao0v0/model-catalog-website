import { base, bytes, download, el, frame, json, pageError, ready, registry, tableHead, tag } from './ui.js'
import { fileName } from './specs.js'

const params = new URLSearchParams(location.search)
const weightsOnly = params.get('view') === 'weights'
const compact = !weightsOnly && params.get('view') !== 'full'

function modelRow({ model, folder }) {
  const { id, name, parameters, weights } = model
  const total = weights.every(file => file.bytes != null)
    ? weights.reduce((sum, file) => sum + file.bytes, 0) : null
  const size = el('td', { class: 'num' })
  if (weights.length === 1) {
    size.append(download(folder, weights[0], bytes(total), 'size-link'))
  } else if (weights.length) {
    size.append(el('a', { href: new URL('#weights', folder), 'aria-label': `${name} 的 ${weights.length} 个权重文件` }, bytes(total)))
  }
  return el('tr', { class: 'model-row' },
    el('td', {}, tag(id, 'model-tag')),
    el('td', {}, el('a', { class: 'model-name', href: folder }, name)),
    el('td', { class: 'num params' }, parameters?.toLocaleString('en-US')),
    size,
    el('td', { class: 'open' }, el('a', {
      class: 'action', href: new URL('#demo', folder), 'aria-label': `在线演示 ${name}`
    }, '演示 →')))
}

function fileSection(entries, kind) {
  const weight = kind === 'weights'
  const rows = []
  for (const { model, folder } of entries) {
    for (const file of model[kind]) {
      rows.push(el('tr', {},
        el('td', {}, el('a', { href: folder, class: 'owner', 'aria-label': model.name },
          tag(model.id, weight ? 'weight-tag' : 'file-tag'))),
        el('td', {}, fileName(file.path)),
        el('td', { class: 'params' }, file.format),
        el('td', { class: 'num' }, bytes(file.bytes)),
        el('td', { class: 'open' }, download(folder, file, '下载 ↓'))))
    }
  }
  if (!rows.length) return null
  const heading = el('tr', { class: 'subhead' },
    el('th', { scope: 'col' }, weightsOnly ? '编号' : ''),
    el('th', { scope: 'col' }, weight ? '权重文件' : '配套文件'),
    el('th', { scope: 'col', class: 'params' }, '格式'),
    el('th', { scope: 'col', class: 'num' }, '大小'),
    el('th', { scope: 'col' }, '下载'))
  return el('tbody', {}, heading, ...rows)
}

function category(name, entries, index) {
  const table = el('table', { class: 'ledger catalog-table', 'aria-label': name })
  if (!weightsOnly) {
    table.append(tableHead(['编号', '模型名称', '参数量', '权重大小', '在线演示']),
      el('tbody', {}, ...entries.map(modelRow)))
  }
  if (!compact) {
    const weights = fileSection(entries, 'weights')
    const files = !weightsOnly && fileSection(entries, 'files')
    if (weights) table.append(weights)
    if (files) table.append(files)
  }
  return el('section', { class: 'category', id: `group-${index}` },
    el('h2', {}, name), table)
}

async function main() {
  const site = await json(new URL('catalog.json', base))
  const contentResponse = await fetch(new URL('content.json', base))
  const content = contentResponse.ok ? await contentResponse.json() : { tools: [] }
  if (!content || !Array.isArray(content.tools)) throw new Error('content.json 无效')
  if (content.tools.some(tool => !tool || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tool.id) ||
    tool.path !== `tools/${tool.id}/` || typeof tool.title !== 'string')) throw new Error('content.json 工具记录无效')
  const preview = site.preview && (!site.models.length || params.has('preview'))
  const dirs = await registry(site, preview)
  const models = await Promise.allSettled(dirs.map(async dir => {
    const folder = new URL(`${dir}/`, base)
    return { folder, model: await json(new URL('model.json', folder)) }
  }))
  const groups = new Map()
  const failed = []
  models.forEach((result, index) => {
    if (result.status === 'rejected') {
      console.error(result.reason)
      failed.push(dirs[index])
      return
    }
    const item = result.value
    if (weightsOnly && !item.model.weights.length) return
    const name = item.model.category || '未分类'
    if (!groups.has(name)) groups.set(name, [])
    groups.get(name).push(item)
  })

  const view = mode => {
    const url = new URL(base)
    if (preview && site.models.length) url.searchParams.set('preview', '')
    if (mode) url.searchParams.set('view', mode)
    return url
  }
  const links = [['精简视图', compact ? '#top' : view()]]
  const categories = [...groups.keys()]
  if (categories.length <= 3) {
    categories.forEach((name, index) => links.push([name, `#group-${index}`]))
  } else {
    links.push(['分类索引', '#categories'])
  }
  if (models.some(item => item.value?.model.weights.length)) links.push(['权重下载', view('weights')])
  if (content.tools.length) links.push(['独立内容', '#content'])
  if (dirs.length) links.push(['模型目录', compact || weightsOnly ? view('full') : '#top'])
  frame(site, links, { preview })

  const main = document.querySelector('main')
  document.title = [weightsOnly ? '权重下载' : site.catalogName, site.siteName].join(' ')
  const title = el('h1', { class: 'stamp' }, el('span', {},
    el('strong', {}, site.siteName), el('span', {}, weightsOnly ? '权重下载' : site.catalogName)))
  main.replaceChildren(el('div', { class: 'summary' }, preview ? '开发示例' : `${dirs.length} 个模型`), title)
  if (categories.length > 3) {
    main.append(el('div', { id: 'categories' }, ...categories.map((name, index) =>
      el('a', { href: `#group-${index}` }, name))))
  }
  for (const dir of failed) {
    const retry = el('button', { type: 'button', class: 'key' }, '重试')
    retry.onclick = () => location.reload()
    main.append(el('p', { role: 'alert' }, `${dir} 加载失败。`, retry))
  }
  categories.forEach((name, index) => main.append(category(name, groups.get(name), index)))
  if (content.tools.length) {
    const rows = content.tools.map(tool => el('tr', {},
      el('td', {}, el('a', { class: 'model-name', href: new URL(tool.path, base) }, tool.title))))
    main.append(el('section', { class: 'category', id: 'content' },
      el('h2', {}, '独立内容'),
      el('table', { class: 'ledger content-table', 'aria-label': '独立内容' }, el('tbody', {}, ...rows))))
  }
  if (!categories.length && !failed.length) main.append(el('p', { class: 'empty' }, '暂无'))
  ready()
}

main().catch(pageError)
