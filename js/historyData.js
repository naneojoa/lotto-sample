/**
 * Historical Lotto Data Manager
 * - Stores user's simulated draws in localStorage
 * - Provides seeded sample dataset (Rounds 500 ~ 1150) for offline/local testing
 * - Supports CSV/JSON import of official DHLottery records
 * - Supports live sync via /api/lotto when deployed on Vercel
 */

const SIM_HISTORY_KEY = 'lotto_sim_history_v1';
const OFFICIAL_DATA_KEY = 'lotto_official_dataset_v1';

// Mulberry32 deterministic PRNG for reproducible sample dataset
function mulberry32(seed) {
  return function () {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateSampleDataset(startRound = 500, endRound = 1150) {
  const rng = mulberry32(20261217);
  const records = [];

  for (let round = startRound; round <= endRound; round++) {
    const pool = Array.from({ length: 45 }, (_, i) => i + 1);
    // Fisher-Yates shuffle
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const numbers = pool.slice(0, 6).sort((a, b) => a - b);
    const bonus = pool[6];
    records.push({
      round,
      numbers,
      bonus,
      source: 'sample',
    });
  }
  return records;
}

export function loadOfficialDataset() {
  try {
    const raw = localStorage.getItem(OFFICIAL_DATA_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch (e) {
    console.warn('Failed to load dataset from localStorage:', e);
  }
  return generateSampleDataset(500, 1150);
}

export function saveOfficialDataset(records) {
  const sorted = [...records].sort((a, b) => a.round - b.round);
  localStorage.setItem(OFFICIAL_DATA_KEY, JSON.stringify(sorted));
  return sorted;
}

export function loadSimHistory() {
  try {
    const raw = localStorage.getItem(SIM_HISTORY_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function addSimHistory(entry) {
  const list = loadSimHistory();
  const record = {
    id: Date.now(),
    timestamp: new Date().toISOString(),
    ...entry,
  };
  list.unshift(record);
  const trimmed = list.slice(0, 200);
  localStorage.setItem(SIM_HISTORY_KEY, JSON.stringify(trimmed));
  return trimmed;
}

export function clearSimHistory() {
  localStorage.removeItem(SIM_HISTORY_KEY);
  return [];
}

/**
 * Parse CSV text: round,n1,n2,n3,n4,n5,n6,bonus
 */
export function parseLottoCSV(csvText) {
  const lines = csvText.trim().split(/\r?\n/);
  const records = [];
  for (const line of lines) {
    const parts = line.split(/[,\t;]+/).map((s) => parseInt(s.trim(), 10));
    if (parts.length >= 8 && parts.every((n) => !Number.isNaN(n))) {
      const [round, ...rest] = parts;
      const numbers = rest.slice(0, 6).sort((a, b) => a - b);
      const bonus = rest[6];
      if (
        numbers.every((n) => n >= 1 && n <= 45) &&
        bonus >= 1 &&
        bonus <= 45
      ) {
        records.push({ round, numbers, bonus, source: 'imported' });
      }
    }
  }
  return records;
}

/**
 * Fetch real round from Vercel serverless proxy (/api/lotto)
 */
export async function fetchRoundFromApi(round) {
  const res = await fetch(`/api/lotto?round=${round}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (data.returnValue !== 'success') {
    throw new Error(`Round ${round} not available`);
  }
  return {
    round: data.drwNo,
    numbers: [
      data.drwtNo1,
      data.drwtNo2,
      data.drwtNo3,
      data.drwtNo4,
      data.drwtNo5,
      data.drwtNo6,
    ].sort((a, b) => a - b),
    bonus: data.bnusNo,
    date: data.drwNoDate,
    source: 'api',
  };
}
