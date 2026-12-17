/**
 * Statistical Analysis & Candidate Explorer
 * - Default range: startRound=500, endRound=1254 (expectedCount=755).
 * - Denominator is always actual valid record count N.
 * - Uses Wilson 95% confidence interval (z = 1.959964) instead of Wald interval.
 * - Separates empirical ratios from theoretical uniform probabilities.
 */

export const WILSON_Z_95 = 1.959964;

export const THEORETICAL = {
  mainInclusionProb: 6 / 45,          // ~0.133333 (13.33%)
  slotShareProb: 1 / 45,              // ~0.022222 (2.22%)
  bonusInclusionProb: 1 / 45,         // ~0.022222 (2.22%)
  specificComboProb: 1 / 8145060,     // ~1.2277e-7
  specificSecondProb: 6 / 8145060,    // 1 / 1,357,510
  expectedOddRatio: 23 / 45,          // ~51.11%
  expectedHighRatio: 23 / 45,         // ~51.11%
  expectedSum: 138,                   // E[S] = 138
  expectedSumVar: 897,                // Var(S) = 897
  expectedSumSD: Math.sqrt(897),      // ~29.95
  expectedConsecutivePairs: 44 / 66,  // E[A] = 2/3 ≈ 0.6667 pairs/draw
};

export function computeWilsonInterval(count, n, z = WILSON_Z_95) {
  if (n <= 0) {
    return { pHat: 0, center: 0, half: 0, lower: 0, upper: 0 };
  }
  const pHat = count / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (pHat + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((pHat * (1 - pHat)) / n + z2 / (4 * n * n))) / denom;
  return {
    pHat,
    center,
    half,
    lower: Math.max(0, center - half),
    upper: Math.min(1, center + half),
  };
}

export function analyzeDataset(records, startRound = 500, endRound = 1254) {
  const expectedCount = Math.max(1, endRound - startRound + 1);
  const filtered = [...(records || [])]
    .filter((r) => r.round >= startRound && r.round <= endRound)
    .sort((a, b) => a.round - b.round);

  const N = filtered.length;
  const mainCounts = new Array(46).fill(0);
  const bonusCounts = new Array(46).fill(0);
  const lastSeenRound = new Array(46).fill(0);

  let oddTotal = 0;
  let highTotal = 0;
  let sumTotal = 0;
  let sumSqTotal = 0;
  let consecutiveTotal = 0;
  const oddDist = new Array(7).fill(0);
  const highDist = new Array(7).fill(0);

  const minRound = N > 0 ? filtered[0].round : null;
  const maxRound = N > 0 ? filtered[N - 1].round : null;

  const present = new Set();
  for (const r of filtered) {
    present.add(r.round);
    let roundSum = 0;
    let roundOdds = 0;
    let roundHighs = 0;
    for (let i = 0; i < r.numbers.length; i++) {
      const n = r.numbers[i];
      mainCounts[n]++;
      lastSeenRound[n] = Math.max(lastSeenRound[n], r.round);
      if (n % 2 === 1) {
        oddTotal++;
        roundOdds++;
      }
      if (n >= 23) {
        highTotal++;
        roundHighs++;
      }
      roundSum += n;
      if (i > 0 && r.numbers[i] === r.numbers[i - 1] + 1) {
        consecutiveTotal++;
      }
    }
    oddDist[roundOdds]++;
    highDist[roundHighs]++;
    sumTotal += roundSum;
    sumSqTotal += roundSum * roundSum;

    if (r.bonus >= 1 && r.bonus <= 45) {
      bonusCounts[r.bonus]++;
    }
  }

  const missingRounds = [];
  for (let r = startRound; r <= endRound; r++) {
    if (!present.has(r)) missingRounds.push(r);
  }

  const numberStats = [];
  let sumMainRatio = 0;
  let sumSlotShare = 0;
  let sumBonusRatio = 0;

  for (let n = 1; n <= 45; n++) {
    const c = mainCounts[n];
    const b = bonusCounts[n];
    const mainWilson = computeWilsonInterval(c, N);
    const bonusWilson = computeWilsonInterval(b, N);
    const mainSlotShare = N > 0 ? c / (6 * N) : 0;

    sumMainRatio += mainWilson.pHat;
    sumSlotShare += mainSlotShare;
    sumBonusRatio += bonusWilson.pHat;

    numberStats.push({
      num: n,
      mainCount: c,
      bonusCount: b,
      mainPerDrawRatio: mainWilson.pHat,
      mainWilsonCenter: mainWilson.center,
      mainWilsonHalf: mainWilson.half,
      mainLower95: mainWilson.lower,
      mainUpper95: mainWilson.upper,
      mainSlotShare,
      slotLower95: mainWilson.lower / 6,
      slotUpper95: mainWilson.upper / 6,
      bonusPerDrawRatio: bonusWilson.pHat,
      bonusLower95: bonusWilson.lower,
      bonusUpper95: bonusWilson.upper,
      gap: maxRound !== null && lastSeenRound[n] > 0 ? maxRound - lastSeenRound[n] : null,
    });
  }

  const avgSum = N > 0 ? sumTotal / N : 0;
  const sumVariance = N > 1 ? Math.max(0, sumSqTotal / N - avgSum * avgSum) : 0;

  const hotMain = [...numberStats].sort((a, b) => b.mainCount - a.mainCount || a.num - b.num).slice(0, 10);
  const coldMain = [...numberStats].sort((a, b) => a.mainCount - b.mainCount || a.num - b.num).slice(0, 10);

  return {
    startRound,
    endRound,
    expectedCount,
    totalRounds: N,
    minRound,
    maxRound,
    missingRounds,
    isComplete: N === expectedCount && missingRounds.length === 0,
    avgSum,
    sumSD: Math.sqrt(sumVariance),
    avgOddRatio: N > 0 ? oddTotal / (N * 6) : 0,
    avgHighRatio: N > 0 ? highTotal / (N * 6) : 0,
    avgConsecutive: N > 0 ? consecutiveTotal / N : 0,
    oddDist,
    highDist,
    sumsCheck: {
      mainPerDrawRatioSum: sumMainRatio,
      mainSlotShareSum: sumSlotShare,
      bonusPerDrawRatioSum: sumBonusRatio,
    },
    numberStats,
    hotMain,
    coldMain,
  };
}

/**
 * Sequential weighted sampling without replacement (cumulative weight draw).
 */
export function sampleSixWithoutReplacement(weightsMap, rng = Math.random) {
  const pool = [];
  for (let n = 1; n <= 45; n++) {
    pool.push({ num: n, w: Math.max(1e-9, weightsMap[n] ?? 1) });
  }

  const picked = [];
  for (let k = 0; k < 6; k++) {
    let totalW = 0;
    for (const item of pool) totalW += item.w;
    let r = rng() * totalW;
    let chosenIdx = pool.length - 1;
    for (let i = 0; i < pool.length; i++) {
      r -= pool[i].w;
      if (r <= 0) {
        chosenIdx = i;
        break;
      }
    }
    picked.push(pool[chosenIdx].num);
    pool.splice(chosenIdx, 1);
  }
  return picked.sort((a, b) => a - b);
}

/**
 * Generate 6-number candidate sets (no bonus ball).
 * - mode: 'uniform' (1/45) or 'empirical' (c_n / 6N slot share, preference option only)
 * - No silent fallback when filter fails; reports failures explicitly.
 */
export function generateCandidateSets(analysis, options = {}) {
  const {
    mode = 'uniform',
    count = 5,
    useBalanceFilter = true,
    maxAttemptsPerSet = 200,
    rng = Math.random,
  } = options;

  const weights = new Array(46).fill(1);
  if (mode === 'empirical' && analysis.totalRounds > 0) {
    for (const st of analysis.numberStats) {
      weights[st.num] = Math.max(1e-6, st.mainSlotShare);
    }
  }

  const sets = [];
  const seenKeys = new Set();
  const failures = [];

  for (let s = 0; s < count; s++) {
    let matched = null;

    for (let attempt = 0; attempt < maxAttemptsPerSet; attempt++) {
      const picked = sampleSixWithoutReplacement(weights, rng);
      const key = picked.join(',');
      if (seenKeys.has(key)) continue;

      const sum = picked.reduce((a, b) => a + b, 0);
      const oddCount = picked.filter((n) => n % 2 === 1).length;
      const highCount = picked.filter((n) => n >= 23).length;
      let consec = 0;
      for (let i = 1; i < picked.length; i++) {
        if (picked[i] === picked[i - 1] + 1) consec++;
      }

      if (useBalanceFilter) {
        const ok =
          sum >= 105 &&
          sum <= 175 &&
          oddCount >= 2 &&
          oddCount <= 4 &&
          highCount >= 2 &&
          highCount <= 4 &&
          consec <= 1;
        if (!ok) continue;
      }

      seenKeys.add(key);
      matched = { numbers: picked, sum, oddCount, highCount, consec };
      break;
    }

    if (matched) {
      sets.push(matched);
    } else {
      failures.push({
        slotIndex: s + 1,
        reason: `${maxAttemptsPerSet}회 시도 내 중복 없는 취향 균형 조건(합 105~175, 홀짝 2~4, 고저 2~4, 연속 ≤1) 충족 실패`,
      });
    }
  }

  return { sets, failures, mode, useBalanceFilter };
}
