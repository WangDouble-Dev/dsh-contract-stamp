export const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

export function pageTargets(mode, custom, count) {
  if (!Number.isInteger(count) || count < 1) throw new Error('请先导入合同。');
  if (mode === 'first') return [0];
  if (mode === 'last') return [count - 1];
  if (mode === 'all') return Array.from({ length: count }, (_, i) => i);
  if (mode !== 'custom' || !custom.trim()) throw new Error('请输入页码，例如 1,3-5。');
  const pages = new Set();
  for (const part of custom.replace(/，/g, ',').split(',')) {
    const match = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!match) throw new Error('页码格式不正确，请使用 1,3-5 这样的格式。');
    const start = Number(match[1]), end = Number(match[2] || start);
    if (start < 1 || end < start || end > count) throw new Error(`页码必须在 1–${count} 之间，且起始页不大于结束页。`);
    for (let page = start; page <= end; page++) pages.add(page - 1);
  }
  return [...pages].sort((a, b) => a - b);
}

export function seamGroup(index, count, requested = 0) {
  const span = requested > 0 ? clamp(Math.floor(requested), 2, count) : count;
  const start = Math.floor(index / span) * span;
  return { index: index - start, length: Math.min(span, count - start), start };
}

// All geometry is in the visible page's top-left coordinate system, at scale 1.
// Preview and export share these rectangles, including clamping on small pages.
export function regularRect(width, height, size, position, preset = 'bottom-right') {
  size = Math.min(size, width, height);
  const margin = Math.min(32, (width - size) / 2, (height - size) / 2);
  const presets = {
    'bottom-right': [width - size - margin, height - size - margin],
    'bottom-left': [margin, height - size - margin],
    'top-right': [width - size - margin, margin],
    center: [(width - size) / 2, (height - size) / 2],
  };
  const [x, y] = position ? [position.x * width, position.y * height] : presets[preset] || presets['bottom-right'];
  return { x: clamp(x, 0, width - size), y: clamp(y, 0, height - size), width: size, height: size };
}

export function seamRect(width, height, size, group, side, alignment) {
  size = Math.min(size, width, height);
  const sliceWidth = size / group.length;
  const margin = Math.min(28, (height - size) / 2);
  return { x: side === 'left' ? 0 : width - sliceWidth,
    y: alignment === 'top' ? margin : alignment === 'bottom' ? height - size - margin : (height - size) / 2,
    width: sliceWidth, height: size };
}

export function inversePoint(transform, x, y) {
  const [a, b, c, d, e, f] = transform;
  const determinant = a * d - b * c;
  if (!determinant) throw new Error('PDF 页面坐标无效。');
  return [(d * (x - e) - c * (y - f)) / determinant, (-b * (x - e) + a * (y - f)) / determinant];
}

// Using PDF.js's viewport also handles CropBox offsets, /Rotate and /UserUnit.
export function pdfPlacement(rect, transform) {
  const origin = inversePoint(transform, rect.x, rect.y + rect.height);
  const right = inversePoint(transform, rect.x + rect.width, rect.y + rect.height);
  const top = inversePoint(transform, rect.x, rect.y);
  return { x: origin[0], y: origin[1],
    width: Math.hypot(right[0] - origin[0], right[1] - origin[1]),
    height: Math.hypot(top[0] - origin[0], top[1] - origin[1]),
    angle: Math.atan2(right[1] - origin[1], right[0] - origin[0]) * 180 / Math.PI };
}
