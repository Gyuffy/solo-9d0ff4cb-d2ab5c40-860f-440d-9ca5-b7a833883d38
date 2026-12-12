import {
  regionOf,
  candidatesOf,
  sameCells,
  sameCandidates,
  hasVWall,
  hasHWall,
  validVWall,
  validHWall,
  applyWall,
  inBounds,
} from '/shared/grid.js';

const canvas = document.getElementById('board');
const ctx = canvas.getContext('2d');
const stage = document.getElementById('stage');
const stageEmpty = document.getElementById('stageEmpty');
const paletteEl = document.getElementById('palette');
const paletteHint = document.getElementById('paletteHint');
const toolLine = document.getElementById('toolLine');
const toolFill = document.getElementById('toolFill');
const toolHint = document.getElementById('toolHint');
const syncEl = document.getElementById('sync');
const syncText = document.getElementById('syncText');
const boardMeta = document.getElementById('boardMeta');
const pendingEl = document.getElementById('pending');
const pendingSize = document.getElementById('pendingSize');
const pendingNote = document.getElementById('pendingNote');
const pendingLabel = document.getElementById('pendingLabel');
const pendingOptions = document.getElementById('pendingOptions');
const confirmBtn = document.getElementById('confirmFill');
const cancelBtn = document.getElementById('cancelFill');
const resetBtn = document.getElementById('resetBoard');
const toastEl = document.getElementById('toast');

const PAPER = '#fffdf8';
const INK = '#332c24';
const HOVER_FILL = 'rgba(47, 42, 36, 0.07)';
const PENDING_TINT = 'rgba(180, 85, 47, 0.16)';

let board = null;
let palette = [];
let colorMap = new Map();
let selectedColor = null;
let tool = 'line';
let cell = 32;
let hover = null;
let pending = null;
let dragging = false;
let dragMode = true;
let lastEdgeKey = null;
let inFlight = 0;
let toastTimer = null;
let hoverRegionCache = { key: null, cells: null, candidates: null };

const lineHint = '从一条公共边的位置起手；该处已有线时就是擦线，没有线时就是画线。拖动可以连续补线。';
const fillHint = '点一格，会选中从该格不跨线能到达的整片区域；片内已有底色时按候选色选择。';

function setTool(next) {
  tool = next;
  toolLine.classList.toggle('is-active', tool === 'line');
  toolLine.setAttribute('aria-checked', String(tool === 'line'));
  toolFill.classList.toggle('is-active', tool === 'fill');
  toolFill.setAttribute('aria-checked', String(tool === 'fill'));
  toolHint.textContent = tool === 'line' ? lineHint : fillHint;
  hover = null;
  draw();
}

function colorHex(id) {
  return colorMap.get(id)?.hex ?? '#999';
}

function colorName(id) {
  return colorMap.get(id)?.name ?? id;
}

function toast(message, duration = 3200) {
  toastEl.textContent = message;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, duration);
}

function setSync(state, text) {
  syncEl.dataset.state = state;
  syncText.textContent = text;
}

async function api(path, body) {
  const res = await fetch(path, body === undefined
    ? { headers: { Accept: 'application/json' } }
    : {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  return { res, data };
}

/* ---------- 布局与绘制 ---------- */

function layout() {
  if (!board) return;
  const stageRect = stage.getBoundingClientRect();
  const maxWidth = Math.max(260, stageRect.width - 20);
  const maxHeight = Math.max(260, window.innerHeight - 250);
  const nextCell = Math.max(12, Math.floor(Math.min(maxWidth / board.width, maxHeight / board.height)));
  const cssWidth = nextCell * board.width;
  const cssHeight = nextCell * board.height;
  const dpr = window.devicePixelRatio || 1;
  const pixelWidth = Math.round(cssWidth * dpr);
  const pixelHeight = Math.round(cssHeight * dpr);

  // 尺寸没变就不重设画布，避免 ResizeObserver 自激循环
  if (nextCell === cell && canvas.width === pixelWidth && canvas.height === pixelHeight) {
    draw();
    return;
  }

  cell = nextCell;
  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${cssHeight}px`;
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  draw();
}

function draw() {
  if (!board) return;
  const width = board.width;
  const height = board.height;
  const w = width * cell;
  const h = height * cell;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, w, h);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const id = board.colors[y][x];
      if (!id) continue;
      ctx.fillStyle = colorHex(id);
      ctx.fillRect(x * cell, y * cell, cell, cell);
    }
  }

  // 区域预览
  if (pending) {
    ctx.fillStyle = PENDING_TINT;
    for (const [x, y] of pending.cells) ctx.fillRect(x * cell, y * cell, cell, cell);
  } else if (hover && hover.type === 'cell') {
    const region = hoverRegion(hover.x, hover.y);
    ctx.fillStyle = HOVER_FILL;
    for (const [x, y] of region.cells) ctx.fillRect(x * cell, y * cell, cell, cell);
  }

  // 格子角上的细小参考点，帮助判断格位，不当作线条
  ctx.fillStyle = 'rgba(51, 44, 36, 0.18)';
  const dot = Math.max(1, Math.round(cell * 0.055));
  for (let y = 0; y <= height; y += 1) {
    for (let x = 0; x <= width; x += 1) {
      ctx.fillRect(x * cell - dot / 2, y * cell - dot / 2, dot, dot);
    }
  }

  // 线条
  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(2, cell * 0.1);
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (const key of board.v) {
    const [x, y] = key.split(',').map(Number);
    ctx.moveTo((x + 1) * cell, y * cell);
    ctx.lineTo((x + 1) * cell, (y + 1) * cell);
  }
  for (const key of board.h) {
    const [x, y] = key.split(',').map(Number);
    ctx.moveTo(x * cell, (y + 1) * cell);
    ctx.lineTo((x + 1) * cell, (y + 1) * cell);
  }
  ctx.stroke();

  // 外框
  ctx.strokeStyle = 'rgba(51, 44, 36, 0.55)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(0.75, 0.75, w - 1.5, h - 1.5);

  // 悬停的边
  if (hover && hover.type === 'edge' && tool === 'line') {
    const { orientation, x, y } = hover;
    ctx.strokeStyle = '#b4552f';
    ctx.lineWidth = Math.max(3, cell * 0.14);
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (orientation === 'v') {
      ctx.moveTo((x + 1) * cell, y * cell);
      ctx.lineTo((x + 1) * cell, (y + 1) * cell);
    } else {
      ctx.moveTo(x * cell, (y + 1) * cell);
      ctx.lineTo((x + 1) * cell, (y + 1) * cell);
    }
    ctx.stroke();
  }

  // 待定区域中点击的那一格
  if (pending) {
    ctx.strokeStyle = '#b4552f';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(pending.x * cell + 1.5, pending.y * cell + 1.5, cell - 3, cell - 3);
    ctx.setLineDash([]);
  }

  boardMeta.textContent = `${width} × ${height} 格 · 第 ${board.revision} 次改动`;
}

function hoverRegion(x, y) {
  const key = `${x},${y},${board.revision},${board.v.length},${board.h.length}`;
  if (hoverRegionCache.key === key) return hoverRegionCache;
  const cells = regionOf(board, x, y);
  hoverRegionCache = { key, cells, candidates: candidatesOf(board, cells) };
  return hoverRegionCache;
}

function locateCell(ev) {
  const rect = canvas.getBoundingClientRect();
  const fx = (ev.clientX - rect.left) / cell;
  const fy = (ev.clientY - rect.top) / cell;
  const x = Math.floor(fx);
  const y = Math.floor(fy);
  if (!inBounds(board, x, y)) return null;
  return { x, y, lx: fx - x, ly: fy - y };
}

function locateEdge(ev) {
  const hit = locateCell(ev);
  if (!hit) return null;
  const { x, y, lx, ly } = hit;
  const options = [];
  if (validVWall(board, x - 1, y)) options.push({ orientation: 'v', x: x - 1, y, d: lx });
  if (validVWall(board, x, y)) options.push({ orientation: 'v', x, y, d: 1 - lx });
  if (validHWall(board, x, y - 1)) options.push({ orientation: 'h', x, y: y - 1, d: ly });
  if (validHWall(board, x, y)) options.push({ orientation: 'h', x, y, d: 1 - ly });
  if (options.length === 0) return null;
  options.sort((a, b) => a.d - b.d);
  const best = options[0];
  if (best.d > 0.44) return null;
  return { type: 'edge', orientation: best.orientation, x: best.x, y: best.y };
}

function edgeKey(edge) {
  return `${edge.orientation}:${edge.x},${edge.y}`;
}

/* ---------- 线条编辑 ---------- */

function setWallOptimistic(edge, on) {
  const result = applyWall(board, edge.orientation, edge.x, edge.y, on);
  if (!result.changed) return false;
  board = result.board;
  hoverRegionCache.key = null;
  draw();
  return true;
}

function queueWall(edge, on) {
  inFlight += 1;
  setSync('busy', '正在同步线条…');
  api('/api/walls', { orientation: edge.orientation, x: edge.x, y: edge.y, on })
    .then(({ res, data }) => {
      if (!res.ok) {
        toast(data.error ?? '线条没有保存成功，已刷新画稿');
        refreshBoard();
        return;
      }
      // 乐观更新已生效；只对齐服务器的修订号，避免拖动过程中回跳
      if (board && typeof data.board?.revision === 'number' && data.board.revision > board.revision) {
        board.revision = data.board.revision;
        draw();
      }
    })
    .catch(() => {
      setSync('down', '网络中断，正在重试…');
      toast('网络中断，线条可能未保存；稍后会自动刷新');
    })
    .finally(() => {
      inFlight -= 1;
      if (inFlight === 0) {
        setSync('ok', '已同步');
        refreshBoard();
      }
    });
}

function paintEdge(edge, on) {
  const key = edgeKey(edge);
  if (key === lastEdgeKey) {
    const existing = edge.orientation === 'v' ? hasVWall(board, edge.x, edge.y) : hasHWall(board, edge.x, edge.y);
    if (existing === on) return;
  }
  lastEdgeKey = key;
  if (setWallOptimistic(edge, on)) queueWall(edge, on);
}

/* ---------- 上色与待定色 ---------- */

function chooseDefault(candidates) {
  if (candidates.length === 0) return selectedColor;
  if (candidates.length === 1) return candidates[0];
  return null;
}

// 提交时附带的快照：范围 + 候选色，服务器据此判断期间是否有别的改动
function snapshotOf(cells, candidates) {
  return { seenCells: cells.map((c) => [c[0], c[1]]), seenCandidates: candidates.slice() };
}

function buildPending(x, y, { note = '', keepColor = null } = {}) {
  const cells = regionOf(board, x, y);
  const candidates = candidatesOf(board, cells);
  const color = keepColor && (candidates.length === 0 || candidates.includes(keepColor))
    ? keepColor
    : chooseDefault(candidates);
  return { x, y, cells, candidates, ...snapshotOf(cells, candidates), color, note };
}

function describeChange(before, after) {
  const sameCount = sameCells(before.cells, after.cells);
  const sameColors = sameCandidates(before.candidates, after.candidates);
  if (sameCount && sameColors) return '';
  if (!sameCount && !sameColors) return '画稿刚有改动：这片区域的范围和候选色都变了，请按现状重新选择。';
  if (!sameCount) return '画稿刚有改动：线条让这片区域的范围变了，请按现状重新选择。';
  return '画稿刚有改动：这片区域现有的底色变了，请按现状重新选择。';
}

function openPending(x, y, options = {}) {
  pending = buildPending(x, y, options);
  hover = null;
  renderPending();
  draw();
}

function closePending() {
  pending = null;
  pendingEl.hidden = true;
  draw();
}

function renderPending() {
  if (!pending) {
    pendingEl.hidden = true;
    return;
  }
  pendingEl.hidden = false;
  pendingSize.textContent = `${pending.cells.length} 格`;
  pendingNote.hidden = !pending.note;
  if (pending.note) pendingNote.textContent = pending.note;

  pendingOptions.innerHTML = '';
  if (pending.candidates.length === 0) {
    pendingLabel.textContent = pending.color
      ? `这片区域还没有底色，将使用「${colorName(pending.color)}」。`
      : '这片区域还没有底色，请先在调色板选一种颜色。';
    if (pending.color) {
      const chip = document.createElement('span');
      chip.className = 'candidate-static';
      const dot = document.createElement('span');
      dot.className = 'chip';
      dot.style.background = colorHex(pending.color);
      chip.append(dot, document.createTextNode(colorName(pending.color)));
      pendingOptions.append(chip);
    }
  } else {
    pendingLabel.textContent = pending.candidates.length === 1
      ? '这片区域沿用它原有的底色：'
      : '这片区域含多种底色，请选一种沿用（空白格会一起铺上）：';
    for (const id of pending.candidates) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'candidate';
      btn.setAttribute('aria-pressed', String(pending.color === id));
      const dot = document.createElement('span');
      dot.className = 'chip';
      dot.style.background = colorHex(id);
      btn.append(dot, document.createTextNode(colorName(id)));
      btn.addEventListener('click', () => {
        if (!pending) return;
        pending.color = id;
        renderPending();
      });
      pendingOptions.append(btn);
    }
  }

  confirmBtn.disabled = !pending.color;
  cancelBtn.disabled = false;
}

async function fill(x, y) {
  if (!board) return;
  const cells = regionOf(board, x, y);
  const candidates = candidatesOf(board, cells);
  if (candidates.length >= 2) {
    openPending(x, y);
    paletteHint.textContent = '候选色都来自这片区域原有的底色；定色前若被线条分开，会按分开后的各片重新确认。';
    return;
  }
  const color = chooseDefault(candidates);
  if (!color) {
    openPending(x, y, { note: '先选一种颜色，再点这片区域。' });
    return;
  }
  await submitFill(x, y, color, cells, candidates);
}

async function submitFill(x, y, color, seenCells, seenCandidates) {
  inFlight += 1;
  confirmBtn.disabled = true;
  setSync('busy', '正在上色…');
  try {
    const { res, data } = await api('/api/fill', { x, y, color, seenCells, seenCandidates });
    if (res.status === 409) {
      board = data.board;
      hoverRegionCache.key = null;
      const note = data.message ?? '画稿刚有改动，请按现状重新选择。';
      openPending(x, y, { note });
      draw();
      toast(note, 4200);
      return;
    }
    if (!res.ok) {
      toast(data.error ?? '上色没有成功');
      await refreshBoard();
      return;
    }
    board = data.board;
    hoverRegionCache.key = null;
    closePending();
    paletteHint.textContent = '给全空白的区域上色时，使用这里选中的颜色。';
    draw();
    const count = data.region?.cells?.length ?? 0;
    toast(data.filled === false
      ? `这 ${count} 格已经都是「${colorName(color)}」。`
      : `已铺上「${colorName(color)}」，共 ${count} 格。`);
  } catch {
    setSync('down', '网络中断，正在重试…');
    toast('网络中断，上色没有提交成功');
  } finally {
    inFlight -= 1;
    if (inFlight === 0) setSync('ok', '已同步');
    if (pending) renderPending();
  }
}

/* ---------- 画稿同步 ---------- */

async function refreshBoard() {
  if (!board) return;
  try {
    const { res, data } = await api('/api/board');
    if (!res.ok) throw new Error('bad status');
    const previous = board;
    board = data.board;
    if (data.palette) applyPalette(data.palette);
    if (pending) {
      if (!inBounds(board, pending.x, pending.y)) {
        closePending();
      } else {
        const cells = regionOf(board, pending.x, pending.y);
        const candidates = candidatesOf(board, cells);
        if (!sameCells(cells, pending.seenCells) || !sameCandidates(candidates, pending.seenCandidates)) {
          const note = describeChange(
            { cells: pending.seenCells, candidates: pending.seenCandidates },
            { cells, candidates },
          );
          // 按现状重建待定面板：范围、候选色与快照都以最新画稿为准
          pending = buildPending(pending.x, pending.y, { note, keepColor: pending.color });
          renderPending();
          toast(note, 3800);
        }
      }
    }
    if (!previous || previous.revision !== board.revision || previous.width !== board.width) {
      hoverRegionCache.key = null;
      draw();
    }
    setSync('ok', '已同步');
  } catch {
    setSync('down', '连接中断，正在重试…');
  }
}

function applyPalette(list) {
  if (!Array.isArray(list) || list.length === 0) return;
  const changed = palette.length !== list.length || list.some((c, i) => c.id !== palette[i]?.id);
  palette = list;
  colorMap = new Map(list.map((c) => [c.id, c]));
  if (!selectedColor || !colorMap.has(selectedColor)) selectedColor = list[0].id;
  if (changed) renderPalette();
}

function renderPalette() {
  paletteEl.innerHTML = '';
  for (const color of palette) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'swatch';
    btn.style.background = color.hex;
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-selected', String(selectedColor === color.id));
    btn.setAttribute('aria-label', color.name);
    btn.title = color.name;
    const name = document.createElement('span');
    name.className = 'swatch-name';
    name.textContent = color.name;
    btn.append(name);
    btn.addEventListener('click', () => {
      selectedColor = color.id;
      for (const other of paletteEl.querySelectorAll('.swatch')) {
        other.setAttribute('aria-selected', String(other === btn));
      }
      if (pending && pending.candidates.length === 0) {
        pending.color = color.id;
        renderPending();
      }
      paletteHint.textContent = '给全空白的区域上色时，使用这里选中的颜色。';
    });
    paletteEl.append(btn);
  }
}

/* ---------- 事件 ---------- */

canvas.addEventListener('pointerdown', (ev) => {
  if (!board || ev.button !== 0) return;
  canvas.setPointerCapture(ev.pointerId);
  if (tool === 'line') {
    const edge = locateEdge(ev);
    if (!edge) return;
    dragging = true;
    lastEdgeKey = null;
    const exists = edge.orientation === 'v' ? hasVWall(board, edge.x, edge.y) : hasHWall(board, edge.x, edge.y);
    dragMode = !exists;
    paintEdge(edge, dragMode);
    hover = edge;
    draw();
  } else {
    const hit = locateCell(ev);
    if (!hit) return;
    hover = { type: 'cell', x: hit.x, y: hit.y };
    fill(hit.x, hit.y);
  }
});

canvas.addEventListener('pointermove', (ev) => {
  if (!board) return;
  if (tool === 'line' && dragging) {
    const edge = locateEdge(ev);
    if (edge) {
      hover = edge;
      paintEdge(edge, dragMode);
    } else {
      hover = null;
    }
    draw();
    return;
  }
  if (tool === 'line') {
    const edge = locateEdge(ev);
    const changed = (edge && (!hover || hover.type !== 'edge' || edgeKey(edge) !== edgeKey(hover))) || (!edge && hover);
    hover = edge;
    if (changed) draw();
    return;
  }
  const hit = locateCell(ev);
  const next = hit ? { type: 'cell', x: hit.x, y: hit.y } : null;
  const changed = Boolean(next) !== Boolean(hover) || (next && hover && (next.x !== hover.x || next.y !== hover.y));
  if (changed) {
    hover = next;
    draw();
  }
});

function endStroke(ev) {
  if (!dragging) return;
  dragging = false;
  lastEdgeKey = null;
  if (ev && canvas.hasPointerCapture?.(ev.pointerId)) canvas.releasePointerCapture(ev.pointerId);
}

canvas.addEventListener('pointerup', endStroke);
canvas.addEventListener('pointercancel', endStroke);
canvas.addEventListener('pointerleave', () => {
  if (dragging) return;
  if (hover) {
    hover = null;
    draw();
  }
});

canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

toolLine.addEventListener('click', () => setTool('line'));
toolFill.addEventListener('click', () => setTool('fill'));

confirmBtn.addEventListener('click', () => {
  if (!pending || !pending.color) return;
  submitFill(pending.x, pending.y, pending.color, pending.seenCells, pending.seenCandidates);
});

cancelBtn.addEventListener('click', () => {
  closePending();
  paletteHint.textContent = '给全空白的区域上色时，使用这里选中的颜色。';
});

resetBtn.addEventListener('click', async () => {
  if (!window.confirm('清空整张画稿并重新开始？线条和底色都会清掉。')) return;
  setSync('busy', '正在重开画稿…');
  try {
    const { res, data } = await api('/api/reset', { width: board?.width ?? 24, height: board?.height ?? 16 });
    if (!res.ok) {
      toast(data.error ?? '重开失败');
      return;
    }
    board = data.board;
    closePending();
    hoverRegionCache.key = null;
    layout();
    setSync('ok', '已同步');
    toast('已重开一张空白画稿。');
  } catch {
    setSync('down', '连接中断，正在重试…');
  }
});

window.addEventListener('resize', layout);
if (typeof ResizeObserver === 'function') {
  new ResizeObserver(() => layout()).observe(stage);
}

/* ---------- 启动 ---------- */

async function boot() {
  renderPalette();
  try {
    const { res, data } = await api('/api/board');
    if (!res.ok) throw new Error('bad status');
    board = data.board;
    applyPalette(data.palette ?? []);
    selectedColor = palette[0]?.id ?? null;
    renderPalette();
    stageEmpty.hidden = true;
    setSync('ok', '已同步');
    layout();
    setTool('line');
    setInterval(() => {
      if (inFlight === 0 && !dragging) refreshBoard();
    }, 1500);
  } catch {
    setSync('down', '连不上画稿，正在重试…');
    stageEmpty.textContent = '连不上画稿服务，正在重试…';
    setTimeout(boot, 1500);
  }
}

boot();
