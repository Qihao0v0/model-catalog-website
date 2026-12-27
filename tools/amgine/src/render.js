import { ALPHABET, N } from './math/perm.js';

function canvasSize(canvas, fallback = 520) {
  // Draw in CSS pixels. Clamping the logical size above the displayed size
  // stretches circles into ellipses when the layout column is narrower.
  const width = canvas.clientWidth || fallback;
  const height = canvas.clientHeight || fallback;
  const ratio = window.devicePixelRatio || 1;
  const pixelWidth = Math.round(width * ratio);
  const pixelHeight = Math.round(height * ratio);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  return { context, width, height };
}

function colorFor(value, min = 0, max = 1) {
  const normalized = Math.max(0, Math.min(1, (value - min) / Math.max(max - min, 1e-12)));
  const red = Math.round(245 - 190 * normalized);
  const green = Math.round(248 - 135 * normalized);
  const blue = Math.round(255 - 20 * normalized);
  return `rgb(${red}, ${green}, ${blue})`;
}

export function drawHeatmap(canvas, matrix, title = 'S 对称双随机层') {
  const { context: ctx, width, height } = canvasSize(canvas);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#111827';
  ctx.font = '13px system-ui, sans-serif';
  ctx.fillText(title, 12, 18);
  const left = 34;
  const top = 40;
  const size = Math.min(width - left - 10, height - top - 24);
  const cell = size / N;
  let maximum = 1;
  for (let index = 0; index < matrix.length; index += 1) maximum = Math.max(maximum, matrix[index]);
  for (let row = 0; row < N; row += 1) {
    for (let column = 0; column < N; column += 1) {
      const value = matrix[row * N + column];
      ctx.fillStyle = colorFor(value, 0, maximum);
      ctx.fillRect(left + column * cell, top + row * cell, Math.ceil(cell), Math.ceil(cell));
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
      ctx.strokeRect(left + column * cell, top + row * cell, cell, cell);
    }
  }
  ctx.fillStyle = '#334155';
  ctx.font = `${Math.max(8, Math.min(11, cell * 0.75))}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  for (let index = 0; index < N; index += 1) {
    const x = left + (index + 0.5) * cell;
    const y = top + (index + 0.7) * cell;
    ctx.fillText(ALPHABET[index], x, top - 7);
    ctx.textAlign = 'right';
    ctx.fillText(ALPHABET[index], left - 5, y);
    ctx.textAlign = 'center';
  }
  ctx.textAlign = 'left';
  ctx.font = '11px system-ui, sans-serif';
  ctx.fillStyle = '#64748b';
  ctx.fillText(`范围 0 … ${maximum.toFixed(3)}`, left, height - 8);
}

export function drawRing(canvas, matrix, title = '26 节点连线环图') {
  const { context: ctx, width, height } = canvasSize(canvas, 420);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#111827';
  ctx.font = '13px system-ui, sans-serif';
  ctx.fillText(title, 12, 18);
  const centerX = width / 2;
  const centerY = height / 2 + 10;
  const radius = Math.max(60, Math.min(width, height) * 0.36);
  const points = Array.from({ length: N }, (_, index) => {
    const angle = -Math.PI / 2 + (index / N) * Math.PI * 2;
    return { x: centerX + radius * Math.cos(angle), y: centerY + radius * Math.sin(angle) };
  });
  let max = 0;
  for (let index = 0; index < matrix.length; index += 1) max = Math.max(max, Math.abs(matrix[index]));
  ctx.lineWidth = 1;
  for (let row = 0; row < N; row += 1) {
    for (let column = row + 1; column < N; column += 1) {
      const value = Math.max(Math.abs(matrix[row * N + column]), Math.abs(matrix[column * N + row]));
      if (value < Math.max(0.04, max * 0.08)) continue;
      ctx.strokeStyle = `rgba(37, 99, 235, ${Math.min(0.8, 0.12 + value / Math.max(max, 1e-9))})`;
      ctx.lineWidth = 1 + 2 * value / Math.max(max, 1e-9);
      ctx.beginPath();
      ctx.moveTo(points[row].x, points[row].y);
      ctx.lineTo(points[column].x, points[column].y);
      ctx.stroke();
    }
  }
  for (let index = 0; index < N; index += 1) {
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#1d4ed8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(points[index].x, points[index].y, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#1e3a8a';
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ALPHABET[index], points[index].x, points[index].y);
  }
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}

export function drawLoss(canvas, history) {
  const { context: ctx, width, height } = canvasSize(canvas, 520);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#111827';
  ctx.font = '13px system-ui, sans-serif';
  ctx.fillText('Loss 曲线', 12, 18);
  const left = 42;
  const right = width - 12;
  const top = 30;
  const bottom = height - 28;
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.strokeRect(left, top, right - left, bottom - top);
  if (!history || history.length === 0) return;
  const values = history.map((entry) => Number(entry.loss)).filter(Number.isFinite);
  if (values.length === 0) return;
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (Math.abs(max - min) < 1e-9) {
    max += 1;
    min -= 1;
  }
  ctx.strokeStyle = '#2563eb';
  ctx.lineWidth = 2;
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, Math.max(0, right - left), Math.max(0, bottom - top));
  ctx.clip();
  ctx.beginPath();
  values.forEach((value, index) => {
    const x = left + (values.length === 1 ? 0 : index / (values.length - 1)) * (right - left);
    const y = Math.max(top, Math.min(bottom, bottom - ((value - min) / (max - min)) * (bottom - top)));
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = '#64748b';
  ctx.font = '11px system-ui, sans-serif';
  ctx.fillText(`max ${max.toFixed(4)}`, left, height - 11);
  ctx.textAlign = 'right';
  ctx.fillText(`min ${min.toFixed(4)}`, right, height - 11);
  ctx.textAlign = 'left';
}

export function drawDashboard(elements, result, history) {
  if (!result) return;
  drawHeatmap(elements.matrixCanvas, result.S);
  drawRing(elements.ringCanvas, result.M || result.S, 'M₀ 映射连线环图');
  drawLoss(elements.lossCanvas, history);
}
