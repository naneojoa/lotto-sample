/**
 * Official Lotto Data & Simulator History Manager
 * - Default range: 500..1254 (expectedCount = 755).
 * - Never generates or mixes virtual/sample data into official records.
 * - Loads saved official snapshot from ./data/lotto_draws.json (with fallback check) or localStorage v3.
 * - Enforces strict integer, uniqueness, range (1..45), and bonus-disjoint validation for CSV & JSON.
 */

export const DEFAULT_START_ROUND = 500;
export const DEFAULT_END_ROUND = 1254;
export const DEFAULT_EXPECTED_COUNT = DEFAULT_END_ROUND - DEFAULT_START_ROUND + 1; // 755

const SIM_HISTORY_KEY = 'lotto_sim_history_v1';
const OFFICIAL_SNAPSHOT_KEY = 'lotto_official_snapshot_v3';

export function parseStrictPositiveInt(val) {
  if (typeof val === 'number') {
    return Number.isInteger(val) && val > 0 ? val : null;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const n = Number(trimmed);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  return null;
}

export function validateAndNormalizeRecords(rawList) {
  const byRound = new Map();
  let rejectedCount = 0;
  let duplicateRounds = 0;
  const conflicts = [];

  for (const item of rawList || []) {
    if (!item || typeof item !== 'object') {
      rejectedCount++;
      continue;
    }
    const round = parseStrictPositiveInt(item.round);
    const bonus = parseStrictPositiveInt(item.bonus);
    const rawNums = Array.isArray(item.numbers) ? item.numbers : [];
    const nums = rawNums.map(parseStrictPositiveInt);

    if (
      round === null ||
      bonus === null ||
      nums.length !== 6 ||
      nums.some((n) => n === null || n < 1 || n > 45) ||
      bonus < 1 ||
      bonus > 45 ||
      new Set(nums).size !== 6 ||
      nums.includes(bonus)
    ) {
      rejectedCount++;
      continue;
    }

    const normalized = {
      round,
      drawDate: typeof item.drawDate === 'string' ? item.drawDate.trim() : '',
      numbers: [...nums].sort((a, b) => a - b),
      bonus,
    };

    if (byRound.has(round)) {
      duplicateRounds++;
      const prev = byRound.get(round);
      if (
        prev.bonus !== normalized.bonus ||
        prev.numbers.join(',') !== normalized.numbers.join(',')
      ) {
        conflicts.push({ round, existing: prev, incoming: normalized });
      }
      continue;
    }
    byRound.set(round, normalized);
  }

  const records = Array.from(byRound.values()).sort((a, b) => a.round - b.round);
  return { records, rejectedCount, duplicateRounds, conflicts };
}

export function buildSnapshotMeta(
  records,
  {
    startRound = DEFAULT_START_ROUND,
    endRound = DEFAULT_END_ROUND,
    endpointId = 'user_upload',
    requestTemplate = null,
    collectedAt = new Date().toISOString(),
    error = null,
  } = {}
) {
  const expectedCount = Math.max(1, endRound - startRound + 1);
  const inRange = (records || [])
    .filter((r) => r.round >= startRound && r.round <= endRound)
    .sort((a, b) => a.round - b.round);

  const present = new Set(inRange.map((r) => r.round));
  const missingRounds = [];
  for (let r = startRound; r <= endRound; r++) {
    if (!present.has(r)) missingRounds.push(r);
  }

  let status = 'not_collected';
  if (inRange.length > 0) {
    status = inRange.length === expectedCount && missingRounds.length === 0 ? 'complete' : 'partial';
  } else if (error) {
    status = 'failed';
  }

  return {
    status,
    endpointId,
    requestTemplate,
    collectedAt,
    startRound,
    endRound,
    expectedCount,
    actualCount: inRange.length,
    missingRounds,
    conflictRounds: [],
    error: error || (status === 'partial' ? `목표 ${expectedCount}회 중 ${missingRounds.length}개 회차 누락` : null),
    records: inRange,
  };
}

export async function loadOfficialSnapshot() {
  try {
    const cached = localStorage.getItem(OFFICIAL_SNAPSHOT_KEY);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (parsed && Array.isArray(parsed.records) && parsed.records.length > 0) {
        return parsed;
      }
    }
  } catch (e) {
    console.warn('Failed to read cached official snapshot:', e);
  }

  for (const path of ['./data/lotto_draws.json', './data/lotto_500.json']) {
    try {
      const res = await fetch(path, { cache: 'no-store' });
      if (res.ok) {
        const snap = await res.json();
        if (snap && Array.isArray(snap.records) && snap.records.length > 0) {
          return snap;
        }
      }
    } catch (e) {
      console.warn(`Failed to load ${path}:`, e);
    }
  }

  return buildSnapshotMeta([], {
    startRound: DEFAULT_START_ROUND,
    endRound: DEFAULT_END_ROUND,
    endpointId: null,
    collectedAt: null,
    error: '공식 스냅샷 파일(./data/lotto_draws.json)이 비어 있거나 로드할 수 없습니다.',
  });
}

export function saveOfficialSnapshot(snapshot) {
  localStorage.setItem(OFFICIAL_SNAPSHOT_KEY, JSON.stringify(snapshot));
  return snapshot;
}

export function parseLottoCSV(csvText) {
  const lines = csvText.trim().split(/\r?\n/);
  const rawList = [];
  let skippedHeader = false;

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx].trim();
    if (!line) continue;
    const parts = line.split(/[,\t;]+/).map((s) => s.trim());

    if (idx === 0 && !/^\d+$/.test(parts[0])) {
      skippedHeader = true;
      continue;
    }

    if (parts.length < 8) {
      rawList.push(null);
      continue;
    }

    rawList.push({
      round: parts[0],
      numbers: parts.slice(1, 7),
      bonus: parts[7],
      drawDate: parts[8] || '',
    });
  }

  const result = validateAndNormalizeRecords(rawList);
  return { ...result, skippedHeader };
}

export function parseLottoJSON(jsonText) {
  const parsed = JSON.parse(jsonText);
  const rawList = Array.isArray(parsed) ? parsed : parsed?.records;
  if (!Array.isArray(rawList)) {
    throw new Error('JSON 형식이 올바르지 않습니다. 배열 또는 { records: [...] } 구조여야 합니다.');
  }
  const result = validateAndNormalizeRecords(rawList);
  const meta = !Array.isArray(parsed)
    ? {
        endpointId: parsed.endpointId || parsed.sourceUrl || 'json_upload',
        collectedAt: parsed.collectedAt || new Date().toISOString(),
      }
    : { endpointId: 'json_upload', collectedAt: new Date().toISOString() };
  return { ...result, meta };
}

export async function fetchRoundFromApi(round) {
  const res = await fetch(`/api/lotto?round=${round}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const { records } = validateAndNormalizeRecords([data]);
  if (records.length !== 1) {
    throw new Error(`Round ${round} validation failed`);
  }
  return { record: records[0], sourceUrl: data.sourceUrl || '/api/lotto' };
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
