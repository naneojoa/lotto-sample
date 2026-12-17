import assert from 'node:assert/strict';
import fs from 'node:fs';
import { analyzeDataset, generateCandidateSets } from '../js/stats.js';
import { BALL_RADIUS_M, LottoPhysicsEngine } from '../js/physics.js';
import { DrawStateMachine, FIXED_DT } from '../js/drawMachine.js';

const snap = JSON.parse(fs.readFileSync(new URL('../data/lotto_draws.json', import.meta.url), 'utf8'));

// 1. Range switching: 500..1254 (755) vs 755..1254 (500)
const a755 = analyzeDataset(snap.records, 500, 1254);
assert.equal(a755.totalRounds, 755);
assert.equal(a755.isComplete, true);
assert.ok(Math.abs(a755.sumsCheck.mainPerDrawRatioSum - 6.0) < 1e-9);
assert.ok(Math.abs(a755.sumsCheck.mainSlotShareSum - 1.0) < 1e-9);
assert.ok(Math.abs(a755.sumsCheck.bonusPerDrawRatioSum - 1.0) < 1e-9);

const a500 = analyzeDataset(snap.records, 755, 1254);
assert.equal(a500.totalRounds, 500);
assert.equal(a500.isComplete, true);
assert.equal(a500.minRound, 755);
assert.equal(a500.maxRound, 1254);

// 2. Unfiltered uniform 5-game baseline
const baseline = generateCandidateSets(a755, {
  mode: 'uniform',
  count: 5,
  useBalanceFilter: false,
});
assert.equal(baseline.sets.length, 5);
assert.equal(baseline.failures.length, 0);
const keys = new Set();
for (const s of baseline.sets) {
  assert.equal(s.numbers.length, 6);
  assert.equal(new Set(s.numbers).size, 6);
  assert.ok(s.numbers.every((n) => Number.isInteger(n) && n >= 1 && n <= 45));
  keys.add(s.numbers.join(','));
}
assert.equal(keys.size, 5);

// 3. Fixed RNG causing duplicate sets -> explicit failure without fallback
const dupTest = generateCandidateSets(a755, {
  mode: 'uniform',
  count: 5,
  useBalanceFilter: false,
  maxAttemptsPerSet: 5,
  rng: () => 0.0,
});
assert.equal(dupTest.sets.length, 1);
assert.equal(dupTest.failures.length, 4);

// 4. 3D Physics zero initial overlap + fixed-timestep stability
let seed = 12345;
const seededRng = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const phys = new LottoPhysicsEngine(seededRng);
for (let i = 0; i < phys.balls.length; i++) {
  for (let j = i + 1; j < phys.balls.length; j++) {
    const a = phys.balls[i];
    const b = phys.balls[j];
    const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    assert.ok(d >= 2 * BALL_RADIUS_M - 1e-6, `Initial overlap between ${a.num} and ${b.num}: ${d}`);
  }
}

const sm = new DrawStateMachine(phys, null);
sm.start();
// Simulate up to 90 seconds (10800 fixed steps at 120Hz) until COMPLETED
for (let k = 0; k < 10800 && sm.phase !== 'COMPLETED'; k++) {
  sm.update(FIXED_DT);
}
for (const b of phys.balls) {
  assert.ok(Number.isFinite(b.x) && Number.isFinite(b.y) && Number.isFinite(b.z));
  assert.ok(Number.isFinite(b.vx) && Number.isFinite(b.vy) && Number.isFinite(b.vz));
}
assert.equal(sm.phase, 'COMPLETED', `Expected COMPLETED, got ${sm.phase} (main=${sm.mainNumbers.length})`);
assert.equal(sm.mainNumbers.length, 6);
assert.ok(sm.bonusNumber >= 1 && sm.bonusNumber <= 45);
console.log(`[PASS] Full 3D draw completed in ${sm.simElapsed.toFixed(2)}s: [${sm.mainNumbers.join(', ')}] + ${sm.bonusNumber}`);

console.log('[PASS] Node.js ESM tests passed: range switching (755/500), uniform 5-game, duplicate failure, 3D rack & physics stability.');
