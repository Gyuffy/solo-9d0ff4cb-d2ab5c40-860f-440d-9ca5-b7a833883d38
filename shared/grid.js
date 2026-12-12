// 画稿的纯逻辑：墙（线条）、连通区域、底色候选与上色。
//
// 坐标约定：
//   cell(x, y)            格子，0 <= x < width，0 <= y < height
//   v wall "x,y"          格子 (x,y) 与 (x+1,y) 之间的竖线
//   h wall "x,y"          格子 (x,y) 与 (x,y+1) 之间的横线
// 状态对象可直接 JSON 序列化。

import { COLOR_IDS } from './palette.js';

const vKey = (x, y) => `${x},${y}`;
const hKey = (x, y) => `${x},${y}`;

function keyCompare(a, b) {
  const [ax, ay] = a.split(',').map(Number);
  const [bx, by] = b.split(',').map(Number);
  return ay - by || ax - bx;
}

export function createBoard(width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 100 || height > 100) {
    throw new RangeError('画稿尺寸必须是 1..100 之间的整数');
  }
  return {
    width,
    height,
    revision: 0,
    v: [],
    h: [],
    colors: Array.from({ length: height }, () => Array(width).fill(null)),
  };
}

export function cloneBoard(board) {
  return {
    width: board.width,
    height: board.height,
    revision: board.revision,
    v: board.v.slice(),
    h: board.h.slice(),
    colors: board.colors.map((row) => row.slice()),
  };
}

export function inBounds(board, x, y) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < board.width && y < board.height;
}

export function validVWall(board, x, y) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < board.width - 1 && y < board.height;
}

export function validHWall(board, x, y) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < board.width && y < board.height - 1;
}

export function hasVWall(board, x, y) {
  return board.v.includes(vKey(x, y));
}

export function hasHWall(board, x, y) {
  return board.h.includes(hKey(x, y));
}

/**
 * 返回从 (sx, sy) 出发、上下左右不跨线能到达的格子，按行优先排序。
 * @returns {Array<[number, number]>}
 */
export function regionOf(board, sx, sy) {
  if (!inBounds(board, sx, sy)) throw new RangeError('格子坐标越界');
  const { width, height } = board;
  const vset = new Set(board.v);
  const hset = new Set(board.h);
  const seen = new Uint8Array(width * height);
  const stack = [sy * width + sx];
  const indices = [];

  while (stack.length > 0) {
    const index = stack.pop();
    if (seen[index]) continue;
    seen[index] = 1;
    indices.push(index);
    const x = index % width;
    const y = (index - x) / width;

    if (x > 0 && !vset.has(vKey(x - 1, y))) stack.push(index - 1);
    if (x < width - 1 && !vset.has(vKey(x, y))) stack.push(index + 1);
    if (y > 0 && !hset.has(hKey(x, y - 1))) stack.push(index - width);
    if (y < height - 1 && !hset.has(hKey(x, y))) stack.push(index + width);
  }

  indices.sort((a, b) => a - b);
  return indices.map((index) => [index % width, Math.floor(index / width)]);
}

/** 区域内出现的非空底色，去重排序。空白（null）不算一种颜色。 */
export function candidatesOf(board, cells) {
  const found = new Set();
  for (const [x, y] of cells) {
    const color = board.colors[y][x];
    if (color !== null && color !== undefined) found.add(color);
  }
  return [...found].sort();
}

export function regionInfo(board, x, y) {
  const cells = regionOf(board, x, y);
  return { cells, candidates: candidatesOf(board, cells) };
}

export function sameCells(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i][0] !== b[i][0] || a[i][1] !== b[i][1]) return false;
  }
  return true;
}

export function sameCandidates(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * 用 color 给 (x, y) 所在整片区域上色。
 * @returns {{board: object, cells: Array<[number, number]>, changed: boolean}}
 */
export function applyFill(board, x, y, color) {
  if (!inBounds(board, x, y)) throw new RangeError('格子坐标越界');
  if (!COLOR_IDS.includes(color)) throw new RangeError('颜色不在调色板中');
  const cells = regionOf(board, x, y);
  const next = cloneBoard(board);
  let changed = false;
  for (const [cx, cy] of cells) {
    if (next.colors[cy][cx] !== color) {
      next.colors[cy][cx] = color;
      changed = true;
    }
  }
  if (changed) next.revision = board.revision + 1;
  return { board: changed ? next : board, cells, changed };
}

/**
 * 在相邻格公共边上画线（on=true）或擦线（on=false）。
 * @param {'v'|'h'} orientation
 * @returns {{board: object, changed: boolean}}
 */
export function applyWall(board, orientation, x, y, on) {
  if (orientation === 'v' ? !validVWall(board, x, y) : orientation === 'h' ? !validHWall(board, x, y) : true) {
    throw new RangeError('边坐标越界');
  }
  const list = orientation === 'v' ? board.v : board.h;
  const key = orientation === 'v' ? vKey(x, y) : hKey(x, y);
  const already = list.includes(key);
  if (already === on) return { board, changed: false };

  const next = cloneBoard(board);
  const nextList = on ? [...list, key] : list.filter((item) => item !== key);
  nextList.sort(keyCompare);
  if (orientation === 'v') next.v = nextList;
  else next.h = nextList;
  next.revision = board.revision + 1;
  return { board: next, changed: true };
}
