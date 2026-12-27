import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Signal } from '../src/lib/baseline';
import { GameIndicators } from '../src/components/Indicators';

function render(signal: Signal) {
  return renderToStaticMarkup(createElement(GameIndicators, {
    comparison: { signals: [signal] }, quality: ['acc', 'err', 'prec', 'acpl'].includes(signal.key),
  }));
}

test('game variation compares the spread, independently of the adjusted marker', () => {
  const result = render({ key: 'cons', value: 7.1, peer: 5, z: -3.25 });
  assert.match(result, /Accuracy varied about 42% more than for peers/);
  assert.match(result, /±7.1 pts vs ±5.0 pts for peers/);
  assert.match(result, /More variable.*Peer average.*Steadier/);
  assert.match(result, /−3.3 SD/);
  assert.match(result, /left:50%/);
  assert.match(render({key:'time', value: 0.976, peer: 0.964, z: -0.1}), /0.98 vs 0.96 for peers.*about 2% more/);
  assert.match(render({key:'time', value: 0.8, peer: 1, z: 4.8}), /Move times varied about 20% less.*\+4.8 SD/);
});

test('indicator text uses percentage points for rates, centipawns for loss and correct directions', () => {
  assert.match(render({key:'err', value:0.08, peer:0.1, z:1}), /2.0 percentage points lower.*More errors.*Fewer errors/);
  assert.match(render({key:'acpl', value:41, peer:43, z:1}), /Lost 2.0 cp less per move/);
  assert.match(render({key:'acc', value:86, peer:85, z:1}), /1.0 percentage point higher/);
  for (const key of ['prec', 'hard'] as const) {
    assert.match(render({key, value:0.67, peer:0.62, z:1}), /5.0 percentage points higher/);
  }
});

test('tied or missing measurements do not give spurious directions', () => {
  const same = render({key:'acc', value:85.01, peer:85, z:-0.001});
  assert.match(same, /About the same as peers/);
  assert.doesNotMatch(same, /−0.0 SD/);
  const missing = render({key:'time', value:null, peer:1, z:null});
  assert.match(missing, /Needs usable clock times/);
  assert.doesNotMatch(missing, /Peer average|NaN|SD/);
  assert.doesNotMatch(render({key:'cons', value:7, peer:0, z:-1}), /Infinity|NaN/);
});
