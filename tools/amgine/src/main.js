import { getPreset, PAIRING_PRESETS, ROTOR_PRESETS } from './presets.js';
import { drawDashboard } from './render.js';
import { DifferentiablePermutationModel } from './math/model.js';
import {
  formatNotches,
  normalizeNotches,
  parseRotorConfig,
  permutationFromWiring,
  serializeRotorConfig,
} from './math/perm.js';

const root = document.querySelector('#content-amgine');
const $ = (id) => root.querySelector(`#${id}`);
const CONFIG_LIMIT_BYTES = 64 * 1024;
const CONFIG_FILE_NAME = 'amgine-config.json';
const elements = {
  presetSelect: $('presetSelect'), loadPresetButton: $('loadPresetButton'), resetButton: $('resetButton'),
  randomizeButton: $('randomizeButton'), inputSequence: $('inputSequence'), targetPattern: $('targetPattern'),
  xNormPreview: $('xNormPreview'), xNormMeta: $('xNormMeta'), yNormPreview: $('yNormPreview'),
  yNormMeta: $('yNormMeta'), alignmentPreview: $('alignmentPreview'), alignmentStatus: $('alignmentStatus'),
  lossMode: $('lossMode'), matchMode: $('matchMode'), offsetRange: $('offsetRange'), offsetValue: $('offsetValue'),
  tauInput: $('tauInput'), minTauInput: $('minTauInput'), sinkhornStepsInput: $('sinkhornStepsInput'),
  learningRateInput: $('learningRateInput'), lambdaDiscInput: $('lambdaDiscInput'), lambdaTraceInput: $('lambdaTraceInput'),
  traceTargetInput: $('traceTargetInput'), stepsPerFrameInput: $('stepsPerFrameInput'), annealInput: $('annealInput'),
  doubleStepInput: $('doubleStepInput'), bWiringInput: $('bWiringInput'), bPresetSelect: $('bPresetSelect'),
  runButton: $('runButton'), singleStepButton: $('singleStepButton'), clearHistoryButton: $('clearHistoryButton'),
  configText: $('configText'), exportConfigButton: $('exportConfigButton'), importConfigButton: $('importConfigButton'),
  downloadConfigButton: $('downloadConfigButton'), configFileInput: $('configFileInput'),
  copyOutputButton: $('copyOutputButton'), outputText: $('outputText'), outputConfidence: $('outputConfidence'),
  pairingList: $('pairingList'), runState: $('runState'), frameRate: $('frameRate'), lossValue: $('lossValue'),
  matchCount: $('matchCount'), temperatureValue: $('temperatureValue'), traceValue: $('traceValue'),
  gradientValue: $('gradientValue'), residualValue: $('residualValue'), invariantText: $('invariantText'),
  message: $('message'), matrixCanvas: $('matrixCanvas'), ringCanvas: $('ringCanvas'), lossCanvas: $('lossCanvas'),
};

const model = new DifferentiablePermutationModel();
let running = false;
let result = null;
let history = [];
let messageTimer = null;
let frameCounter = 0;
let frameWindowStart = performance.now();
let stepsPerFrame = model.stepsPerFrame;
let normalizationPreviewKey = '';
let resizeFrame = 0;

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

function readDraftNumber(element, fallback, { minimum = -Infinity, maximum = Infinity, integer = false } = {}) {
  const text = String(element?.value ?? '').trim();
  if (!text) return fallback;
  const value = Number(text);
  if (!Number.isFinite(value)) return fallback;
  return clamp(integer ? Math.trunc(value) : value, minimum, maximum);
}

function hasValidDraftNumber(element) {
  const text = String(element?.value ?? '').trim();
  return text.length > 0 && Number.isFinite(Number(text));
}

function rotorInput(index, field) {
  return root.querySelector(`[data-rotor="${index}"][data-field="${field}"]`);
}

function rotorPresetSelect(index) {
  return root.querySelector(`[data-rotor-preset="${index}"]`);
}

function setMessage(text, duration = 2600) {
  elements.message.textContent = text;
  if (messageTimer) clearTimeout(messageTimer);
  if (duration > 0) messageTimer = setTimeout(() => { elements.message.textContent = ''; }, duration);
}

function letterForIndex(value) {
  const raw = Math.trunc(Number(value) || 0);
  const index = ((raw % 26) + 26) % 26;
  return String.fromCharCode(65 + index);
}

function normalizeInputText(value) {
  return String(value ?? '').toUpperCase().replace(/[^A-Z]/g, '');
}

function normalizeTargetText(value) {
  return String(value ?? '').toUpperCase().replace(/[^A-Z_?*]/g, '').replace(/[?*]/g, '_');
}

function updateRotorLetters() {
  for (let index = 0; index < 3; index += 1) {
    for (const field of ['position', 'ring', 'notch']) {
      const input = rotorInput(index, field);
      const output = root.querySelector(`[data-letter-for="${index}-${field}"]`);
      if (!input || !output) continue;
      output.textContent = '—';
      try {
        if (field === 'notch') output.textContent = normalizeNotches(input.value).map(letterForIndex).join('/');
        else if (hasValidDraftNumber(input)) output.textContent = letterForIndex(input.value);
      } catch {
        output.textContent = '—';
      }
    }
  }
}

function matchingRotorPreset(rotor) {
  const notchKey = (notches) => JSON.stringify([...normalizeNotches(notches)].sort((left, right) => left - right));
  for (const [name, preset] of Object.entries(ROTOR_PRESETS)) {
    if (rotor.wiring === preset.wiring
      && notchKey(rotor.notch) === notchKey(preset.notch)) return name;
  }
  return 'custom';
}

function matchingPairingPreset(wiring) {
  return Object.entries(PAIRING_PRESETS).find(([, value]) => value === wiring)?.[0] || 'custom';
}

function syncPresetSelections() {
  model.rotors.forEach((rotor, index) => {
    const select = rotorPresetSelect(index);
    if (select) select.value = matchingRotorPreset(rotor);
  });
  elements.bPresetSelect.value = matchingPairingPreset(model.getPairingWiring());
}

function syncModelFromControls({ notify = false } = {}) {
  const tau = readDraftNumber(elements.tauInput, model.tau, { minimum: 0.05, maximum: 10 });
  const minTau = readDraftNumber(elements.minTauInput, model.minTau, { minimum: 0.05, maximum: 10 });
  const sinkhornSteps = readDraftNumber(elements.sinkhornStepsInput, model.sinkhornSteps, { minimum: 1, maximum: 80, integer: true });
  const learningRate = readDraftNumber(elements.learningRateInput, model.learningRate, { minimum: 0.00001, maximum: 1 });
  const lambdaDisc = readDraftNumber(elements.lambdaDiscInput, model.lambdaDisc, { minimum: 0, maximum: 10 });
  const lambdaTrace = readDraftNumber(elements.lambdaTraceInput, model.lambdaTrace, { minimum: 0, maximum: 10 });
  const traceTarget = readDraftNumber(elements.traceTargetInput, model.traceTarget, { minimum: 0, maximum: 26 });
  const nextStepsPerFrame = readDraftNumber(elements.stepsPerFrameInput, stepsPerFrame, { minimum: 1, maximum: 100, integer: true });
  const numericControls = [
    [elements.tauInput, tau], [elements.minTauInput, minTau], [elements.sinkhornStepsInput, sinkhornSteps],
    [elements.learningRateInput, learningRate], [elements.lambdaDiscInput, lambdaDisc],
    [elements.lambdaTraceInput, lambdaTrace], [elements.traceTargetInput, traceTarget],
    [elements.stepsPerFrameInput, nextStepsPerFrame],
  ];
  const allNumbersValid = numericControls.every(([element]) => hasValidDraftNumber(element));
  let valid = allNumbersValid;

  if (hasValidDraftNumber(elements.tauInput)) model.tau = tau;
  if (hasValidDraftNumber(elements.minTauInput)) model.minTau = minTau;
  if (hasValidDraftNumber(elements.sinkhornStepsInput)) model.sinkhornSteps = sinkhornSteps;
  if (hasValidDraftNumber(elements.learningRateInput)) model.learningRate = learningRate;
  if (hasValidDraftNumber(elements.lambdaDiscInput)) model.lambdaDisc = lambdaDisc;
  if (hasValidDraftNumber(elements.lambdaTraceInput)) model.lambdaTrace = lambdaTrace;
  if (hasValidDraftNumber(elements.traceTargetInput)) model.traceTarget = traceTarget;
  if (hasValidDraftNumber(elements.stepsPerFrameInput)) {
    stepsPerFrame = nextStepsPerFrame;
    model.stepsPerFrame = nextStepsPerFrame;
  }
  model.anneal = elements.annealInput.checked;
  model.doubleStep = elements.doubleStepInput.checked;

  try {
    for (let index = 0; index < 3; index += 1) {
      const position = rotorInput(index, 'position');
      const ring = rotorInput(index, 'ring');
      const notch = rotorInput(index, 'notch');
      const wiring = rotorInput(index, 'wiring');
      if (!hasValidDraftNumber(position) || !hasValidDraftNumber(ring) || !String(notch.value).trim()) {
        valid = false;
        continue;
      }
      model.setRotor(index, 'position', position.value);
      model.setRotor(index, 'ring', ring.value);
      model.setRotor(index, 'notch', notch.value);
      permutationFromWiring(wiring.value);
      model.setRotor(index, 'wiring', wiring.value);
    }
    permutationFromWiring(elements.bWiringInput.value);
    model.setPairingWiring(elements.bWiringInput.value);
  } catch (error) {
    valid = false;
    if (notify) setMessage(`置换配置无效：${error.message}`, 5000);
  }
  updateRotorLetters();
  elements.offsetValue.textContent = elements.offsetRange.value;
  return valid;
}

function writeModelToControls() {
  elements.tauInput.value = String(model.tau); elements.minTauInput.value = String(model.minTau);
  elements.sinkhornStepsInput.value = String(model.sinkhornSteps); elements.learningRateInput.value = String(model.learningRate);
  elements.lambdaDiscInput.value = String(model.lambdaDisc); elements.lambdaTraceInput.value = String(model.lambdaTrace);
  elements.traceTargetInput.value = String(model.traceTarget); elements.stepsPerFrameInput.value = String(model.stepsPerFrame);
  elements.annealInput.checked = Boolean(model.anneal); elements.doubleStepInput.checked = Boolean(model.doubleStep);
  model.rotors.forEach((rotor, index) => {
    for (const field of ['position', 'ring', 'notch', 'wiring']) {
      const input = rotorInput(index, field);
      if (input) input.value = field === 'notch' ? formatNotches(rotor.notch) : String(rotor[field]);
    }
  });
  elements.bWiringInput.value = model.getPairingWiring();
  syncPresetSelections(); updateRotorLetters();
}

function dataOptions() {
  return {
    input: elements.inputSequence.value, target: elements.targetPattern.value,
    lossMode: elements.lossMode.value, matchMode: elements.matchMode.value,
    offset: readDraftNumber(elements.offsetRange, 0, { minimum: 0, maximum: 25, integer: true }),
  };
}

function updateOffsetLimit() {
  const length = normalizeInputText(elements.inputSequence.value).length;
  elements.offsetRange.max = String(Math.min(25, Math.max(0, length - 1)));
  if (Number(elements.offsetRange.value) > Number(elements.offsetRange.max)) elements.offsetRange.value = elements.offsetRange.max;
  elements.offsetValue.textContent = elements.offsetRange.value;
}

function updateNormalizationPreview() {
  const previewKey = [
    elements.inputSequence.value,
    elements.targetPattern.value,
    elements.matchMode.value,
    elements.lossMode.value,
    elements.offsetRange.value,
  ].join('\u0001');
  if (previewKey === normalizationPreviewKey) return;
  normalizationPreviewKey = previewKey;
  const x = normalizeInputText(elements.inputSequence.value);
  const y = normalizeTargetText(elements.targetPattern.value);
  elements.xNormPreview.textContent = x; elements.xNormMeta.textContent = `长度 ${x.length}`;
  elements.yNormPreview.textContent = y;
  elements.yNormMeta.textContent = `长度 ${y.length} · 有效目标位 ${Array.from(y).filter((value) => /[A-Z]/.test(value)).length}`;
  const offset = elements.matchMode.value === 'fragment'
    ? clamp(readDraftNumber(elements.offsetRange, 0, { minimum: 0, maximum: 25, integer: true }), 0, x.length) : 0;
  const available = Math.max(0, x.length - offset); const alignedLength = Math.min(available, y.length);
  const displayLength = Math.max(x.length, offset + y.length, 1);
  const xRow = document.createElement('span'); const yRow = document.createElement('span');
  xRow.className = 'alignment-row'; yRow.className = 'alignment-row';
  const xLabel = document.createElement('span'); const yLabel = document.createElement('span');
  xLabel.className = 'alignment-row-label'; yLabel.className = 'alignment-row-label'; xLabel.textContent = 'X'; yLabel.textContent = 'Y';
  xRow.append(xLabel); yRow.append(yLabel);
  for (let index = 0; index < displayLength; index += 1) {
    const xLetter = x[index] || '·'; const targetIndex = index - offset;
    const yLetter = targetIndex >= 0 && targetIndex < y.length ? y[targetIndex] : '·';
    const xCell = document.createElement('span'); const yCell = document.createElement('span');
    xCell.className = 'alignment-cell'; yCell.className = 'alignment-cell'; xCell.textContent = xLetter; yCell.textContent = yLetter;
    const status = index < offset || index >= offset + alignedLength ? 'outside' : yLetter === '_' ? 'wildcard' : xLetter === yLetter ? 'match' : 'mismatch';
    xCell.classList.add(status); yCell.classList.add(status); xRow.append(xCell); yRow.append(yCell);
  }
  elements.alignmentPreview.replaceChildren(xRow, yRow);
  const validCount = Array.from(y.slice(0, alignedLength)).filter((value) => /[A-Z]/.test(value)).length;
  const messages = [];
  if (x.length !== y.length) messages.push(`长度不一致：X ${x.length}，Y ${y.length}`);
  if (y.length > available) messages.push(`Y 超出 X 的可对齐范围（从 ${offset + 1} 位开始最多 ${available} 位）`);
  if (elements.lossMode.value === 'match' && validCount === 0) messages.push('有效匹配位为 0，当前匹配损失不会提供目标约束');
  if (elements.lossMode.value === 'bigram') messages.push('当前为 Bigram 模式，Y 仅作预览，不参与损失');
  if (messages.length === 0) messages.push(`有效对齐区间 X[${offset + 1}..${offset + alignedLength}]，有效目标位 ${validCount}`);
  elements.alignmentStatus.textContent = messages.join(' · ');
  elements.alignmentStatus.className = `alignment-status ${messages.some((message) => /不一致|超出|为 0/.test(message)) ? 'warning' : ''}`;
}

function decodeOutput(nextResult) {
  const letters = []; const confidence = [];
  for (const output of nextResult.outputs) {
    let bestIndex = 0;
    for (let index = 1; index < output.length; index += 1) if (output[index] > output[bestIndex]) bestIndex = index;
    letters.push(letterForIndex(bestIndex)); confidence.push(output[bestIndex]);
  }
  return { text: letters.join(''), confidence };
}

function updateOutputDisplay(nextResult) {
  const output = decodeOutput(nextResult); elements.outputText.value = output.text || '（空）';
  const average = output.confidence.length ? output.confidence.reduce((sum, value) => sum + value, 0) / output.confidence.length : 0;
  elements.outputConfidence.textContent = output.confidence.length
    ? `逐位最大概率平均值 ${average.toFixed(3)}，共 ${output.confidence.length} 位` : '没有可显示的输出位';
  const pairs = []; const matrix = nextResult.M || nextResult.S;
  for (let row = 0; row < 26; row += 1) {
    for (let column = row + 1; column < 26; column += 1) {
      const confidencePair = Math.min(matrix[row * 26 + column], matrix[column * 26 + row]);
      if (confidencePair > 0.85) pairs.push(`${letterForIndex(row)}↔${letterForIndex(column)} (${confidencePair.toFixed(2)})`);
    }
  }
  elements.pairingList.textContent = pairs.length ? pairs.join('  ') : '暂无超过 0.85 的对';
}

function updateMetrics(nextResult) {
  if (!nextResult) return;
  const residual = Math.max(nextResult.invariants.rowResidual, nextResult.invariants.columnResidual);
  elements.lossValue.textContent = nextResult.loss.toFixed(6);
  elements.matchCount.textContent = nextResult.data.lossMode === 'match' ? `${nextResult.data.validCount} / ${nextResult.data.positions.length}` : 'Bigram';
  elements.temperatureValue.textContent = nextResult.temperature.toFixed(4); elements.traceValue.textContent = nextResult.trace.toFixed(4);
  elements.gradientValue.textContent = nextResult.gradientNorm.toExponential(3); elements.residualValue.textContent = residual.toExponential(2);
  elements.invariantText.textContent = `S 对称误差 ${nextResult.invariants.symmetry.toExponential(2)} · M²−I ${nextResult.invariants.involution.toExponential(2)} · diag(M) ${nextResult.invariants.matrixDiagonal.toExponential(2)}`;
  updateOutputDisplay(nextResult); drawDashboard(elements, nextResult, history);
}

function preview({ synchronize = true } = {}) {
  if (synchronize && !syncModelFromControls({ notify: true })) { updateNormalizationPreview(); return false; }
  updateOffsetLimit(); updateNormalizationPreview(); result = model.lossAndGrad(dataOptions()); updateMetrics(result); return true;
}

function optimizeOnce() {
  if (!syncModelFromControls({ notify: false })) return;
  result = model.step(dataOptions()); history.push({ loss: result.loss, step: model.totalUpdates });
  if (history.length > 500) history.shift(); updateMetrics(result);
}

function toggleRunning() {
  if (!running && !syncModelFromControls({ notify: true })) return;
  running = !running; elements.runButton.textContent = running ? '暂停优化' : '开始优化'; elements.runState.textContent = running ? '运行中' : '已暂停';
}

function setPresetFields(preset) {
  elements.inputSequence.value = preset.input; elements.targetPattern.value = preset.target; elements.lossMode.value = preset.lossMode;
  elements.matchMode.value = preset.matchMode; elements.offsetRange.value = String(preset.offset);
  elements.tauInput.value = String(preset.tau ?? 1); elements.minTauInput.value = String(preset.minTau ?? 0.25);
  elements.sinkhornStepsInput.value = String(preset.sinkhornSteps ?? 25); elements.learningRateInput.value = String(preset.learningRate ?? 0.02);
  elements.lambdaDiscInput.value = String(preset.lambdaDisc ?? 0); elements.lambdaTraceInput.value = String(preset.lambdaTrace ?? 0.005);
  elements.traceTargetInput.value = String(preset.traceTarget ?? 6); elements.stepsPerFrameInput.value = String(preset.stepsPerFrame ?? 10);
  elements.annealInput.checked = false; elements.doubleStepInput.checked = Boolean(preset.doubleStep);
  preset.rotors.forEach((rotor, index) => {
    rotorInput(index, 'position').value = String(rotor.position); rotorInput(index, 'ring').value = String(rotor.ring);
    rotorInput(index, 'notch').value = formatNotches(rotor.notch);
    rotorInput(index, 'wiring').value = rotor.wiring ?? model.rotors[index].wiring;
  });
  if (preset.bWiring) elements.bWiringInput.value = preset.bWiring;
  updateOffsetLimit(); updateRotorLetters();
}

function currentSettings() {
  return { tau: model.tau, minTau: model.minTau, anneal: model.anneal, sinkhornSteps: model.sinkhornSteps,
    learningRate: model.learningRate, stepsPerFrame, lambdaDisc: model.lambdaDisc, lambdaTrace: model.lambdaTrace, traceTarget: model.traceTarget };
}

function exportConfig() {
  if (!syncModelFromControls({ notify: true })) return;
  elements.configText.value = serializeRotorConfig(model.rotors, model.doubleStep, model.pairing, currentSettings()); setMessage('已导出当前循环移位配置');
}

function downloadConfig() {
  if (!syncModelFromControls({ notify: true })) return;
  const text = serializeRotorConfig(model.rotors, model.doubleStep, model.pairing, currentSettings());
  elements.configText.value = text;
  let url;
  try {
    url = URL.createObjectURL(new Blob([text + '\n'], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = CONFIG_FILE_NAME;
    link.hidden = true;
    root.append(link);
    link.click();
    link.remove();
    setMessage(`已下载 ${CONFIG_FILE_NAME}`);
  } catch (error) {
    setMessage(`配置下载失败：${error.message}`, 5000);
  } finally {
    if (url) window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function applyPreset() {
  const preset = getPreset(elements.presetSelect.value); running = false; elements.runButton.textContent = '开始优化'; elements.runState.textContent = '已暂停';
  model.reset(preset.seed); model.setRotors(preset.rotors); if (preset.bWiring) model.setPairingWiring(preset.bWiring); model.anneal = false;
  setPresetFields(preset); syncModelFromControls({ notify: true }); syncPresetSelections(); history = []; preview({ synchronize: false });
  elements.configText.value = serializeRotorConfig(model.rotors, model.doubleStep, model.pairing, currentSettings()); setMessage(`已载入 ${preset.name}`);
}

function resetModel() {
  elements.presetSelect.value = 'aligned-hello';
  applyPreset();
  setMessage('已重置 A、Adam 与界面参数');
}

function isPlainRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateConfigShape(parsed) {
  if (parsed === null || typeof parsed !== 'object') throw new Error('配置必须是 JSON 对象或置换数组');
  const rotors = Array.isArray(parsed) ? parsed : parsed.rotors ?? parsed;
  if (!Array.isArray(rotors)) throw new Error('rotors 必须是数组');
  if (rotors.some((rotor) => !isPlainRecord(rotor))) throw new Error('rotors 的每一项都必须是对象');
  if (!Array.isArray(parsed) && parsed.settings !== undefined && !isPlainRecord(parsed.settings)) {
    throw new Error('settings 必须是对象');
  }
}

function validateConfigText(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('配置内容为空');
  if (text.length > CONFIG_LIMIT_BYTES || new TextEncoder().encode(text).length > CONFIG_LIMIT_BYTES) {
    throw new Error('配置内容不能超过 64 KiB');
  }
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new Error('JSON 格式无效'); }
  validateConfigShape(parsed);
}

function importConfigText(rawText) {
  const text = rawText.replace(/^\uFEFF/, '');
  validateConfigText(text);
  const parsed = parseRotorConfig(text); model.setRotors(parsed.rotors); model.setPairingWiring(parsed.bWiring); model.doubleStep = parsed.doubleStep;
  if (parsed.settings) {
    const settings = parsed.settings;
    if (Number.isFinite(Number(settings.tau))) model.tau = clamp(Number(settings.tau), 0.05, 10);
    if (Number.isFinite(Number(settings.minTau))) model.minTau = clamp(Number(settings.minTau), 0.05, 10);
    if (typeof settings.anneal === 'boolean') model.anneal = settings.anneal;
    if (Number.isFinite(Number(settings.sinkhornSteps))) model.sinkhornSteps = clamp(Math.trunc(Number(settings.sinkhornSteps)), 1, 80);
    if (Number.isFinite(Number(settings.learningRate))) model.learningRate = clamp(Number(settings.learningRate), 0.00001, 1);
    if (Number.isFinite(Number(settings.stepsPerFrame))) {
      stepsPerFrame = clamp(Math.trunc(Number(settings.stepsPerFrame)), 1, 100);
      model.stepsPerFrame = stepsPerFrame;
    }
    if (Number.isFinite(Number(settings.lambdaDisc))) model.lambdaDisc = clamp(Number(settings.lambdaDisc), 0, 10);
    if (Number.isFinite(Number(settings.lambdaTrace))) model.lambdaTrace = clamp(Number(settings.lambdaTrace), 0, 10);
    if (Number.isFinite(Number(settings.traceTarget))) model.traceTarget = clamp(Number(settings.traceTarget), 0, 26);
  }
  elements.configText.value = text;
  writeModelToControls(); running = false; elements.runButton.textContent = '开始优化'; elements.runState.textContent = '已暂停'; history = [];
  preview({ synchronize: false }); setMessage('已导入循环移位配置');
}

function handleImportConfig() {
  try {
    importConfigText(elements.configText.value);
  } catch (error) { setMessage(`配置导入失败：${error.message}`, 5000); }
}

async function handleConfigFile() {
  const file = elements.configFileInput.files?.[0];
  if (!file) return;
  try {
    const type = String(file.type || '').toLowerCase();
    if (!/\.json$/i.test(file.name) || (type && type !== 'application/json' && type !== 'text/json')) {
      throw new Error('仅支持 .json 配置文件');
    }
    if (!file.size) throw new Error('配置文件为空');
    if (file.size > CONFIG_LIMIT_BYTES) throw new Error('配置文件不能超过 64 KiB');
    importConfigText(await file.text());
  } catch (error) {
    setMessage(`配置导入失败：${error.message}`, 5000);
  } finally {
    elements.configFileInput.value = '';
  }
}

function applyRotorPreset(index, name) {
  const preset = ROTOR_PRESETS[name]; if (!preset) return;
  rotorInput(index, 'wiring').value = preset.wiring; rotorInput(index, 'notch').value = formatNotches(preset.notch);
  syncModelFromControls({ notify: true }); updateRotorLetters(); if (!running) preview();
}

function applyPairingPreset(name) {
  const wiring = PAIRING_PRESETS[name]; if (!wiring) return;
  elements.bWiringInput.value = wiring; syncModelFromControls({ notify: true }); if (!running) preview();
}

async function copyOutput() {
  const text = elements.outputText.value;
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
    else { elements.outputText.select(); document.execCommand('copy'); elements.outputText.setSelectionRange(0, 0); }
    setMessage('实时输出文本已复制');
  } catch { setMessage('复制失败，请手动选择文本', 4000); }
}

function handleControlInput(control) {
  if (control.matches('[data-field="wiring"]')) rotorPresetSelect(Number(control.dataset.rotor)).value = 'custom';
  if (control === elements.bWiringInput) elements.bPresetSelect.value = 'custom';
  updateOffsetLimit(); updateNormalizationPreview();
  const valid = syncModelFromControls({ notify: false }); if (valid && !running) preview({ synchronize: false });
}

elements.loadPresetButton.addEventListener('click', applyPreset); elements.resetButton.addEventListener('click', resetModel);
elements.randomizeButton.addEventListener('click', () => { model.randomize(Date.now()); history = []; if (!running) preview(); setMessage('已按当前时间种子随机化 A'); });
elements.runButton.addEventListener('click', toggleRunning);
elements.singleStepButton.addEventListener('click', () => { running = false; elements.runButton.textContent = '开始优化'; elements.runState.textContent = '已暂停'; optimizeOnce(); });
elements.clearHistoryButton.addEventListener('click', () => { history = []; if (result) updateMetrics(result); else drawDashboard(elements, null, history); setMessage('已清除 Loss 曲线'); });
elements.exportConfigButton.addEventListener('click', exportConfig); elements.importConfigButton.addEventListener('click', handleImportConfig); elements.copyOutputButton.addEventListener('click', copyOutput);
elements.downloadConfigButton.addEventListener('click', downloadConfig); elements.configFileInput.addEventListener('change', handleConfigFile);
elements.offsetRange.addEventListener('input', () => handleControlInput(elements.offsetRange));
elements.inputSequence.addEventListener('input', () => handleControlInput(elements.inputSequence));
elements.targetPattern.addEventListener('input', () => handleControlInput(elements.targetPattern));
for (const control of root.querySelectorAll('select, input:not([type="file"]), textarea[data-field]')) {
  if (control === elements.inputSequence || control === elements.targetPattern || control === elements.offsetRange) continue;
  control.addEventListener('input', () => handleControlInput(control)); control.addEventListener('change', () => handleControlInput(control));
}
for (const select of root.querySelectorAll('[data-rotor-preset]')) select.addEventListener('change', () => applyRotorPreset(Number(select.dataset.rotorPreset), select.value));
elements.bPresetSelect.addEventListener('change', () => applyPairingPreset(elements.bPresetSelect.value));

function scheduleRedraw() {
  if (resizeFrame) return;
  resizeFrame = requestAnimationFrame(() => {
    resizeFrame = 0;
    if (result) drawDashboard(elements, result, history);
  });
}
window.addEventListener('resize', scheduleRedraw);
if (typeof ResizeObserver === 'function') new ResizeObserver(scheduleRedraw).observe(elements.matrixCanvas.parentElement);

function animationFrame(timestamp) {
  frameCounter += 1;
  if (timestamp - frameWindowStart >= 1000) { elements.frameRate.textContent = `${((frameCounter * 1000) / (timestamp - frameWindowStart)).toFixed(1)} FPS`; frameCounter = 0; frameWindowStart = timestamp; }
  if (running) for (let index = 0; index < clamp(Math.trunc(stepsPerFrame), 1, 100); index += 1) optimizeOnce();
  requestAnimationFrame(animationFrame);
}

applyPreset(); requestAnimationFrame(animationFrame);
