import test from 'node:test';
import assert from 'node:assert/strict';
import { pageTargets, seamGroup, regularRect, seamRect, pdfPlacement } from '../src/geometry.mjs';

test('页码选择去重排序，并拒绝无效范围', () => {
  assert.deepEqual(pageTargets('custom', '5, 1,3-5，2', 5), [0, 1, 2, 3, 4]);
  assert.deepEqual(pageTargets('first', '', 5), [0]);
  assert.deepEqual(pageTargets('last', '', 5), [4]);
  assert.deepEqual(pageTargets('all', '', 2), [0, 1]);
  for (const value of ['', '0', '6', '3-1', '1.5', '2-', '1,,2', '1-999999999']) assert.throws(() => pageTargets('custom', value, 5));
});

test('骑缝章每组完整分片，尾组按实际页数切分', () => {
  assert.deepEqual(Array.from({ length: 7 }, (_, i) => seamGroup(i, 7, 3)), [
    { index: 0, length: 3, start: 0 }, { index: 1, length: 3, start: 0 }, { index: 2, length: 3, start: 0 },
    { index: 0, length: 3, start: 3 }, { index: 1, length: 3, start: 3 }, { index: 2, length: 3, start: 3 },
    { index: 0, length: 1, start: 6 },
  ]);
  assert.deepEqual(seamGroup(4, 5, 0), { index: 4, length: 5, start: 0 });
  assert.deepEqual(seamGroup(4, 5, 100), { index: 4, length: 5, start: 0 });
});

test('不同页面尺寸与拖动位置都保持印章在页内', () => {
  for (const [w, h] of [[595, 842], [842, 595], [40, 30]]) {
    for (const size of [12, 120, 4000]) {
      const rect = regularRect(w, h, size, { x: .99, y: .99 });
      assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= w && rect.y + rect.height <= h);
      for (const side of ['left', 'right']) for (const alignment of ['top', 'center', 'bottom']) {
        const seam = seamRect(w, h, size, { length: 3 }, side, alignment);
        assert.ok(seam.x >= 0 && seam.y >= 0 && seam.x + seam.width <= w && seam.y + seam.height <= h);
      }
    }
  }
});

test('旋转、裁切偏移和 UserUnit 的导出矩形映射回可见页面', () => {
  const rect = { x: 35, y: 67, width: 120, height: 90 };
  for (const transform of [[1,0,0,-1,-20,800], [0,1,1,0,-30,-20], [-1,0,0,1,600,-30], [0,-1,-1,0,800,600], [2,0,0,-2,-40,1600]]) {
    const placement = pdfPlacement(rect, transform), angle = placement.angle * Math.PI / 180;
    const map = (x,y) => [transform[0]*x+transform[2]*y+transform[4], transform[1]*x+transform[3]*y+transform[5]];
    const origin = map(placement.x, placement.y);
    const top = map(placement.x - Math.sin(angle)*placement.height, placement.y + Math.cos(angle)*placement.height);
    const right = map(placement.x + Math.cos(angle)*placement.width, placement.y + Math.sin(angle)*placement.width);
    [origin[0]-rect.x, origin[1]-rect.y-rect.height, top[0]-rect.x, top[1]-rect.y, right[0]-rect.x-rect.width, right[1]-rect.y-rect.height].forEach(diff => assert.ok(Math.abs(diff) < 1e-8));
  }
});
