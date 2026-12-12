import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/index.js';

async function startServer() {
  const app = createApp({ width: 4, height: 3 });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;
  return {
    base,
    app,
    async call(path, body) {
      const res = await fetch(base + path, body === undefined
        ? undefined
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json();
      return { status: res.status, data };
    },
    async stop() {
      await new Promise((resolve) => app.server.close(resolve));
    },
  };
}

test('GET /api/board 返回画稿与调色板', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const { status, data } = await s.call('/api/board');
  assert.equal(status, 200);
  assert.equal(data.board.width, 4);
  assert.equal(data.board.height, 3);
  assert.ok(Array.isArray(data.palette) && data.palette.length >= 4);
});

test('画线在上色时会切断区域', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  for (let y = 0; y < 3; y += 1) {
    await s.call('/api/walls', { orientation: 'v', x: 1, y, on: true });
  }
  const region = await s.call('/api/region?x=0&y=1');
  assert.equal(region.status, 200);
  assert.ok(!region.data.region.cells.some(([x]) => x >= 2));
});

test('范围未变时提交照常上色', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const seen = await s.call('/api/region?x=0&y=0');
  const { status, data } = await s.call('/api/fill', {
    x: 0,
    y: 0,
    color: 'coral',
    seenCells: seen.data.region.cells,
    seenCandidates: seen.data.region.candidates,
  });
  assert.equal(status, 200);
  assert.equal(data.board.colors[0][0], 'coral');
  assert.equal(data.board.colors[2][2], 'coral');
});

test('所点区域范围已变时返回 409 并给出现状', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const seen = await s.call('/api/region?x=0&y=0');
  // 线稿师在别处画线，把 (0,0) 隔成单独一格
  await s.call('/api/walls', { orientation: 'v', x: 0, y: 0, on: true });
  await s.call('/api/walls', { orientation: 'h', x: 0, y: 0, on: true });

  const { status, data } = await s.call('/api/fill', {
    x: 0,
    y: 0,
    color: 'coral',
    seenCells: seen.data.region.cells,
    seenCandidates: seen.data.region.candidates,
  });
  assert.equal(status, 409);
  assert.equal(data.error, 'stale');
  assert.deepEqual(data.region.cells, [[0, 0]]);
  assert.deepEqual(data.board.colors[0][0], null, '被拒绝的提交不能落色');
});

test('候选色已变时返回 409', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  await s.call('/api/walls', { orientation: 'v', x: 1, y: 0, on: true });
  await s.call('/api/walls', { orientation: 'v', x: 1, y: 1, on: true });
  await s.call('/api/walls', { orientation: 'v', x: 1, y: 2, on: true });
  const seen = await s.call('/api/region?x=0&y=0');
  assert.deepEqual(seen.data.region.candidates, []);

  // 涂色员在右侧区域先铺了色，随后左侧这片仍无底色；范围没变，应成功
  await s.call('/api/fill', {
    x: 2,
    y: 0,
    color: 'sky',
    seenCells: (await s.call('/api/region?x=2&y=0')).data.region.cells,
    seenCandidates: [],
  });
  const still = await s.call('/api/fill', {
    x: 0,
    y: 0,
    color: 'coral',
    seenCells: seen.data.region.cells,
    seenCandidates: seen.data.region.candidates,
  });
  assert.equal(still.status, 200);

  // 现在擦掉中间的线，两片合并，左侧候选色变成 sky
  await s.call('/api/walls', { orientation: 'v', x: 1, y: 0, on: false });
  await s.call('/api/walls', { orientation: 'v', x: 1, y: 1, on: false });
  await s.call('/api/walls', { orientation: 'v', x: 1, y: 2, on: false });
  const merged = await s.call('/api/region?x=0&y=0');
  assert.deepEqual(merged.data.region.candidates, ['coral', 'sky']);

  const { status, data } = await s.call('/api/fill', {
    x: 0,
    y: 0,
    color: 'coral',
    seenCells: seen.data.region.cells,
    seenCandidates: seen.data.region.candidates,
  });
  assert.equal(status, 409);
  assert.deepEqual(data.region.candidates, ['coral', 'sky']);
});

test('改动只在别处时，所点区域未变则照常上色', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  await s.call('/api/walls', { orientation: 'v', x: 1, y: 0, on: true });
  await s.call('/api/walls', { orientation: 'v', x: 1, y: 1, on: true });
  await s.call('/api/walls', { orientation: 'v', x: 1, y: 2, on: true });
  await s.call('/api/walls', { orientation: 'h', x: 1, y: 1, on: true });

  const seen = await s.call('/api/region?x=2&y=0');
  // 线稿师在左半边继续改动，与右侧区域无关
  await s.call('/api/walls', { orientation: 'h', x: 0, y: 0, on: true });
  await s.call('/api/walls', { orientation: 'v', x: 0, y: 2, on: true });

  const { status, data } = await s.call('/api/fill', {
    x: 2,
    y: 0,
    color: 'leaf',
    seenCells: seen.data.region.cells,
    seenCandidates: seen.data.region.candidates,
  });
  assert.equal(status, 200);
  assert.equal(data.board.colors[0][2], 'leaf');
  assert.equal(data.board.colors[0][1], null, '左侧区域不应被铺色');
});

test('已有底色时只能从候选色中选', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const region = await s.call('/api/region?x=0&y=0');
  await s.call('/api/fill', {
    x: 0,
    y: 0,
    color: 'sky',
    seenCells: region.data.region.cells,
    seenCandidates: [],
  });
  const now = await s.call('/api/region?x=1&y=1');
  assert.deepEqual(now.data.region.candidates, ['sky']);

  const bad = await s.call('/api/fill', {
    x: 1,
    y: 1,
    color: 'rose',
    seenCells: now.data.region.cells,
    seenCandidates: now.data.region.candidates,
  });
  assert.equal(bad.status, 400);

  const good = await s.call('/api/fill', {
    x: 1,
    y: 1,
    color: 'sky',
    seenCells: now.data.region.cells,
    seenCandidates: now.data.region.candidates,
  });
  assert.equal(good.status, 200);
});

test('非法请求被拒绝', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  assert.equal((await s.call('/api/walls', { orientation: 'x', x: 0, y: 0, on: true })).status, 400);
  assert.equal((await s.call('/api/walls', { orientation: 'v', x: 3, y: 0, on: true })).status, 400);
  const region = await s.call('/api/region?x=0&y=0');
  assert.equal((await s.call('/api/fill', {
    x: 0,
    y: 0,
    color: 'nope',
    seenCells: region.data.region.cells,
    seenCandidates: [],
  })).status, 400);
  assert.equal((await s.call('/api/fill', { x: 0, y: 0, color: 'coral' })).status, 400);
});

test('静态页与共享模块可以访问', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const page = await fetch(`${s.base}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /共绘一格/);
  const shared = await fetch(`${s.base}/shared/grid.js`);
  assert.equal(shared.status, 200);
  const traversal = await fetch(`${s.base}/../server/index.js`);
  assert.notEqual(traversal.status, 200);
});
