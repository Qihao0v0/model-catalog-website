// Keys, visible labels and order are shared by the page, the template check and tests.
export const fields = [
  ['id', '模型编号'],
  ['name', '模型名称'],
  ['category', '模型分类'],
  ['architecture', '模型架构'],
  ['parameters', '参数量'],
  ['input', '输入'],
  ['output', '输出'],
  ['trainingFramework', '训练框架'],
  ['inferenceFramework', '推理框架'],
  ['precision', '数值精度'],
  ['dataset', '训练数据集'],
  ['version', '模型版本'],
  ['releaseDate', '发布日期'],
  ['license', '许可证'],
  ['description', '说明'],
  ['notes', '备注']
]

export const authorKeys = ['description', 'notes']

export function specRows(model, blank = false) {
  return fields.flatMap(([key, label]) => {
    const value = model[key] ?? (!blank && authorKeys.includes(key) ? '暂无' : '')
    const row = { key, label, value }
    return key === 'license' ? [row, ...model.extra] : [row]
  })
}

export function size(bytes) {
  if (bytes == null) return ''
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB']
  const index = bytes ? Math.min(units.length - 1, Math.floor(Math.log2(bytes) / 10)) : 0
  return `${Number((bytes / 1024 ** index).toFixed(2))} ${units[index]}`
}

export function fileName(path) {
  return decodeURIComponent(path.split('/').at(-1))
}

export function safeFile(path) {
  if (typeof path !== 'string' || /[\\?#\x00-\x1f]/.test(path)) return false
  if (path.startsWith('https://')) {
    try {
      const url = new URL(path)
      return !url.username && !url.password && !!fileName(url.pathname)
    } catch { return false }
  }
  return !/[:%]/.test(path) && path.split('/').every(part => part && !part.startsWith('.') && part === part.trim())
}
