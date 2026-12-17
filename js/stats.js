/**
 * Statistical Analysis & Optimal Candidate Engine (500회 ~ 최근 회차 기준)
 * Tracks 1st-prize numbers + bonus (2nd-prize factor) to compute weighted scores
 * and generate balanced candidate combinations.
 */

export function analyzeDataset(records, startRound = 500, endRound = Infinity) {
  const filtered = records.filter((r) => r.round >= startRound && r.round <= endRound);
  const totalRounds = filtered.length;

  const mainFreq = new Array(46).fill(0);
  const bonusFreq = new Array(46).fill(0);
  const recentFreq = new Array(46).fill(0);
  const lastSeenRound = new Array(46).fill(0);

  let oddTotal = 0;
  let sumTotal = 0;
  let consecutiveCount = 0;

  const maxRound = totalRounds > 0 ? filtered[totalRounds - 1].round : 0;
  const recentCutoff = Math.max(startRound, maxRound - 49); // Recent 50 rounds

  for (const r of filtered) {
    let roundSum = 0;
    for (let i = 0; i < r.numbers.length; i++) {
      const n = r.numbers[i];
      mainFreq[n]++;
      lastSeenRound[n] = Math.max(lastSeenRound[n], r.round);
      if (r.round >= recentCutoff) recentFreq[n]++;
      if (n % 2 === 1) oddTotal++;
      roundSum += n;
      if (i > 0 && r.numbers[i] === r.numbers[i - 1] + 1) {
        consecutiveCount++;
      }
    }
    sumTotal += roundSum;

    if (r.bonus >= 1 && r.bonus <= 45) {
      bonusFreq[r.bonus]++;
      lastSeenRound[r.bonus] = Math.max(lastSeenRound[r.bonus], r.round);
    }
  }

  // Compute composite score for each number 1..45
  const numberStats = [];
  const maxMain = Math.max(1, ...mainFreq.slice(1));
  const maxRecent = Math.max(1, ...recentFreq.slice(1));
  const maxBonus = Math.max(1, ...bonusFreq.slice(1));

  for (let n = 1; n <= 45; n++) {
    const gap = maxRound > 0 ? maxRound - (lastSeenRound[n] || startRound) : 0;
    const normMain = mainFreq[n] / maxMain;
    const normRecent = recentFreq[n] / maxRecent;
    const normBonus = bonusFreq[n] / maxBonus;
    const normGap = Math.min(1, gap / 25); // Mild mean-reversion boost for overdue numbers

    // Composite optimal weight (0..100)
    const score =
      (normMain * 0.35 + normRecent * 0.25 + normBonus * 0.20 + normGap * 0.20) * 100;

    numberStats.push({
      num: n,
      mainCount: mainFreq[n],
      bonusCount: bonusFreq[n],
      total12Count: mainFreq[n] + bonusFreq[n], // 1~2등 출현 합계
      recentCount: recentFreq[n],
      gap,
      score: Number(score.toFixed(1)),
    });
  }

  const hotNumbers = [...numberStats].sort((a, b) => b.total12Count - a.total12Count).slice(0, 10);
  const coldNumbers = [...numberStats].sort((a, b) => b.gap - a.gap).slice(0, 10);
  const topScored = [...numberStats].sort((a, b) => b.score - a.score);

  return {
    totalRounds,
    minRound: totalRounds > 0 ? filtered[0].round : 0,
    maxRound,
    avgSum: totalRounds > 0 ? Number((sumTotal / totalRounds).toFixed(1)) : 0,
    avgOddRatio: totalRounds > 0 ? Number(((oddTotal / (totalRounds * 6)) * 100).toFixed(1)) : 50,
    avgConsecutive: totalRounds > 0 ? Number((consecutiveCount / totalRounds).toFixed(2)) : 0,
    numberStats,
    hotNumbers,
    coldNumbers,
    topScored,
  };
}

/**
 * Generate balanced optimal candidate sets using weighted random sampling
 * constrained by historical statistical norms (Sum 105~175, Odd 2..4, High/Low 2..4).
 */
export function generateOptimalCandidates(analysis, setCount = 5) {
  const stats = analysis.numberStats;
  const results = [];

  for (let s = 0; s < setCount; s++) {
    let bestCandidate = null;

    for (let attempt = 0; attempt < 200; attempt++) {
      // Weighted sampling without replacement
      const pool = stats.map((st) => ({
        num: st.num,
        weight: Math.pow(Math.max(1, st.score), 1.35) * (0.75 + Math.random() * 0.5),
      }));
      pool.sort((a, b) => b.weight - a.weight);

      const picked = pool.slice(0, 6).map((p) => p.num).sort((a, b) => a - b);
      const bonus = pool[6].num;

      const sum = picked.reduce((acc, v) => acc + v, 0);
      const oddCount = picked.filter((n) => n % 2 === 1).length;
      const highCount = picked.filter((n) => n >= 23).length;

      let consec = 0;
      for (let i = 1; i < picked.length; i++) {
        if (picked[i] === picked[i - 1] + 1) consec++;
      }

      if (
        sum >= 105 &&
        sum <= 175 &&
        oddCount >= 2 &&
        oddCount <= 4 &&
        highCount >= 2 &&
        highCount <= 4 &&
        consec <= 1
      ) {
        bestCandidate = { numbers: picked, bonus, sum, oddCount, highCount };
        break;
      }
    }

    if (!bestCandidate) {
      const fallback = analysis.topScored.slice(0, 6).map((x) => x.num).sort((a, b) => a - b);
      bestCandidate = {
        numbers: fallback,
        bonus: analysis.topScored[6].num,
        sum: fallback.reduce((a, b) => a + b, 0),
        oddCount: fallback.filter((n) => n % 2 === 1).length,
        highCount: fallback.filter((n) => n >= 23).length,
      };
    }

    results.push(bestCandidate);
  }

  return results;
}
