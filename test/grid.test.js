import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createBoard,
  regionOf,
  regionInfo,
  applyFill,
  applyWall,
  sameCells,
  sameCandidates,
} from '../shared/grid.js';

test('未画线时整张画稿是一片区域', () => {
  const board = createBoard(3, 2);
  assert.equal(regionOf(board, 0, 0).length, 6);
  assert.deepEqual(regionOf(board, 1, 1), [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1]]);
});

test('画线后区域被分开', () => {
  const board = createBoard(2, 1);
  const { board: cut } = applyWall(board, 'v', 0, 0, true);
  assert.deepEqual(regionOf(cut, 0, 0), [[0, 0]]);
  assert.deepEqual(regionOf(cut, 1, 0), [[1, 0]]);
});

test('擦线后区域重新接通', () => {
  const board = createBoard(2, 1);
  const { board: cut } = applyWall(board, 'v', 0, 0, true);
  const { board: merged } = applyWall(cut, 'v', 0, 0, false);
  assert.equal(regionOf(merged, 1, 0).length, 2);
});

test('上色只影响不跨线可达的格子', () => {
  const board = createBoard(3, 1);
  const { board: cut } = applyWall(board, 'v', 0, 0, true);
  const { board: filled } = applyFill(cut, 0, 0, 'coral');
  assert.equal(filled.colors[0][0], 'coral');
  assert.equal(filled.colors[0][1], null);
  assert.equal(filled.colors[0][2], null);
});

test('空白不算候选色，候选色去重排序', () => {
  // 3 格先切成三片，左右两片各铺一色，中间留空
  let board = createBoard(3, 1);
  board = applyWall(board, 'v', 0, 0, true).board;
  board = applyWall(board, 'v', 1, 0, true).board;
  board = applyFill(board, 0, 0, 'sky').board;
  board = applyFill(board, 2, 0, 'amber').board;
  assert.equal(board.colors[0][1], null);
  assert.deepEqual(regionInfo(board, 1, 0).candidates, []);

  board = applyWall(board, 'v', 0, 0, false).board;
  board = applyWall(board, 'v', 1, 0, false).board;
  assert.deepEqual(regionInfo(board, 1, 0).cells, [[0, 0], [1, 0], [2, 0]]);
  assert.deepEqual(regionInfo(board, 1, 0).candidates, ['amber', 'sky']);
});

test('区域里只有一种底色时候选色就是它', () => {
  let board = createBoard(2, 2);
  board = applyFill(board, 0, 0, 'leaf').board;
  const info = regionInfo(board, 1, 1);
  assert.deepEqual(info.candidates, ['leaf']);
});

test('线条改动后每片沿用所含格子原有的底色', () => {
  // 整张先铺 sky；右侧一列隔开，改铺 amber
  let board = createBoard(3, 2);
  board = applyFill(board, 0, 0, 'sky').board;
  board = applyWall(board, 'v', 1, 0, true).board;
  board = applyWall(board, 'v', 1, 1, true).board;
  board = applyFill(board, 2, 0, 'amber').board;
  assert.deepEqual(board.colors, [
    ['sky', 'sky', 'amber'],
    ['sky', 'sky', 'amber'],
  ]);

  // 擦掉右上方的线，三格连通：两种底色都成为候选
  board = applyWall(board, 'v', 1, 0, false).board;
  assert.deepEqual(regionInfo(board, 0, 0).candidates, ['amber', 'sky']);

  // 定色前又把它分开：各片只继承自己那部分的底色
  const cut = applyWall(board, 'v', 1, 0, true).board;
  assert.deepEqual(regionInfo(cut, 0, 0).candidates, ['sky']);
  assert.deepEqual(regionInfo(cut, 0, 1).candidates, ['sky']);
  assert.deepEqual(regionInfo(cut, 2, 0).candidates, ['amber']);
  assert.deepEqual(regionInfo(cut, 2, 1).candidates, ['amber']);
  // 没有任何一格被线条改动顺手染色
  assert.deepEqual(cut.colors, board.colors);
});

test('同一条边重复画线或擦线不产生改动', () => {
  const board = createBoard(2, 1);
  assert.equal(applyWall(board, 'v', 0, 0, false).changed, false);
  const once = applyWall(board, 'v', 0, 0, true);
  assert.equal(once.changed, true);
  assert.equal(applyWall(once.board, 'v', 0, 0, true).changed, false);
  assert.equal(applyWall(once.board, 'v', 0, 0, false).changed, true);
});

test('越界坐标被拒绝', () => {
  const board = createBoard(2, 2);
  assert.throws(() => regionOf(board, 2, 0), RangeError);
  assert.throws(() => applyWall(board, 'v', 1, 0, true), RangeError);
  assert.throws(() => applyWall(board, 'h', 0, 1, true), RangeError);
  assert.throws(() => applyFill(board, 0, 0, 'not-a-color'), /颜色/);
});

test('区域比较辅助函数', () => {
  assert.equal(sameCells([[0, 0], [1, 0]], [[0, 0], [1, 0]]), true);
  assert.equal(sameCells([[0, 0]], [[0, 0], [1, 0]]), false);
  assert.equal(sameCandidates(['a', 'b'], ['a', 'b']), true);
  assert.equal(sameCandidates(['a', 'b'], ['b', 'a']), false);
});
