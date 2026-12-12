import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createBoard,
  regionInfo,
  regionOf,
  candidatesOf,
  applyFill,
  applyWall,
  sameCells,
  sameCandidates,
  inBounds,
  validVWall,
  validHWall,
} from '../shared/grid.js';
import { PALETTE, COLOR_IDS } from '../shared/palette.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const SHARED_DIR = path.join(ROOT, 'shared');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const MAX_BODY = 64 * 1024;

class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

function isInt(value) {
  return Number.isInteger(value);
}

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, '请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, '请求体不是合法 JSON'));
      }
    });
    req.on('error', reject);
  });
}

function parseCells(value) {
  if (!Array.isArray(value) || value.length > 10000) return null;
  const cells = [];
  for (const item of value) {
    if (!Array.isArray(item) || item.length !== 2 || !isInt(item[0]) || !isInt(item[1])) return null;
    cells.push([item[0], item[1]]);
  }
  return cells;
}

function parseCandidates(value) {
  if (!Array.isArray(value) || value.length > PALETTE.length) return null;
  if (!value.every((item) => typeof item === 'string')) return null;
  return value.slice();
}

function serveStatic(req, res, pathname) {
  let baseDir;
  let relative;
  if (pathname.startsWith('/shared/')) {
    baseDir = SHARED_DIR;
    relative = pathname.slice('/shared/'.length);
  } else {
    baseDir = PUBLIC_DIR;
    relative = pathname === '/' ? 'index.html' : pathname.slice(1);
  }
  let decoded;
  try {
    decoded = decodeURIComponent(relative);
  } catch {
    return json(res, 400, { error: '路径不合法' });
  }
  const filePath = path.resolve(baseDir, decoded);
  if (!filePath.startsWith(baseDir + path.sep) && filePath !== baseDir) {
    return json(res, 404, { error: '找不到该文件' });
  }
  fs.readFile(filePath, (err, data) => {
    if (err) return json(res, 404, { error: '找不到该文件' });
    const type = MIME[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

/**
 * 生成应用：共享一块画稿，线稿师与涂色员通过 HTTP 共同编辑。
 * @param {{ board?: object, width?: number, height?: number }} options
 */
export function createApp(options = {}) {
  const state = {
    board: options.board ? structuredClone(options.board) : createBoard(options.width ?? 24, options.height ?? 16),
  };

  function getBoard() {
    return state.board;
  }

  async function handleApi(req, res, url) {
    const { pathname } = url;

    if (req.method === 'GET' && pathname === '/api/board') {
      return json(res, 200, { board: state.board, palette: PALETTE });
    }

    if (req.method === 'POST' && pathname === '/api/walls') {
      const body = await readJson(req);
      const { orientation, x, y, on } = body;
      if (orientation !== 'v' && orientation !== 'h') throw new HttpError(400, '线条方向必须是 v 或 h');
      if (!isInt(x) || !isInt(y)) throw new HttpError(400, '边坐标必须是整数');
      if (typeof on !== 'boolean') throw new HttpError(400, 'on 必须是布尔值');
      const board = state.board;
      const valid = orientation === 'v' ? validVWall(board, x, y) : validHWall(board, x, y);
      if (!valid) throw new HttpError(400, '这条公共边不在画稿范围内');
      const result = applyWall(board, orientation, x, y, on);
      state.board = result.board;
      return json(res, 200, { board: state.board, changed: result.changed });
    }

    if (req.method === 'POST' && pathname === '/api/fill') {
      const body = await readJson(req);
      const { x, y, color } = body;
      const seenCells = parseCells(body.seenCells);
      const seenCandidates = parseCandidates(body.seenCandidates);
      if (!isInt(x) || !isInt(y)) throw new HttpError(400, '格子坐标必须是整数');
      if (!seenCells) throw new HttpError(400, 'seenCells 必须是由 [x, y] 组成的数组');
      if (!seenCandidates) throw new HttpError(400, 'seenCandidates 必须是颜色 id 数组');
      if (typeof color !== 'string' || !COLOR_IDS.includes(color)) throw new HttpError(400, '所选颜色不在调色板中');

      const board = state.board;
      if (!inBounds(board, x, y)) throw new HttpError(400, '格子坐标越界');

      const current = regionInfo(board, x, y);
      const stale = !sameCells(current.cells, seenCells) || !sameCandidates(current.candidates, seenCandidates);
      if (stale) {
        return json(res, 409, {
          error: 'stale',
          message: '你查看后画稿的线条或底色已变化，这片区域的范围或候选色和当时不同，请按现状重新选择。',
          board,
          region: current,
        });
      }

      if (current.candidates.length > 0 && !current.candidates.includes(color)) {
        throw new HttpError(400, `这片区域沿用了原有底色，请从候选色中选择：${current.candidates.join('、')}`, {
          region: current,
        });
      }

      const result = applyFill(board, x, y, color);
      state.board = result.board;
      return json(res, 200, {
        board: state.board,
        region: { cells: result.cells, candidates: candidatesOf(result.board, result.cells) },
        filled: result.changed,
      });
    }

    if (req.method === 'POST' && pathname === '/api/reset') {
      const body = await readJson(req);
      const width = isInt(body.width) && body.width > 0 && body.width <= 100 ? body.width : 24;
      const height = isInt(body.height) && body.height > 0 && body.height <= 100 ? body.height : 16;
      state.board = createBoard(width, height);
      return json(res, 200, { board: state.board });
    }

    if (req.method === 'GET' && pathname === '/api/region') {
      const x = Number(url.searchParams.get('x'));
      const y = Number(url.searchParams.get('y'));
      const board = state.board;
      if (!isInt(x) || !isInt(y) || !inBounds(board, x, y)) throw new HttpError(400, '格子坐标越界');
      return json(res, 200, { region: regionInfo(board, x, y), revision: board.revision });
    }

    throw new HttpError(404, '接口不存在');
  }

  const server = http.createServer((req, res) => {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      return json(res, 400, { error: '请求地址不合法' });
    }
    if (url.pathname.startsWith('/api/')) {
      handleApi(req, res, url).catch((err) => {
        if (res.headersSent) return;
        if (err instanceof HttpError) return json(res, err.status, { error: err.message, ...err.extra });
        console.error(err);
        return json(res, 500, { error: '服务器内部错误' });
      });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return json(res, 405, { error: '不支持的请求方法' });
    }
    serveStatic(req, res, url.pathname);
  });

  return { server, state, getBoard };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT ?? 3000);
  const { server } = createApp();
  server.listen(port, '0.0.0.0', () => {
    console.log(`画稿页已启动：http://localhost:${port}`);
  });
}
