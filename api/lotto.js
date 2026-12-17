/**
 * Vercel Serverless Function: DHLottery API Proxy
 * Probes official DHLottery endpoints and matches the exact requested round.
 * Endpoint: /api/lotto?round=1254
 */

const ROUND_ENDPOINTS = [
  (r) => `https://www.dhlottery.co.kr/lt645/selectPstLt645InfoNew.do?srchLtEpsd=${r}`,
  (r) => `https://www.dhlottery.co.kr/lt645/selectPstLt645Info.do?srchLtEpsd=${r}`,
  (r) => `https://www.dhlottery.co.kr/common.do?method=getLottoNumber&drwNo=${r}`,
];

function normalizeRecord(data, targetRound) {
  if (!data || typeof data !== 'object') return null;

  if (data.returnValue === 'success' && Number(data.drwNo) === targetRound) {
    const nums = [
      data.drwtNo1, data.drwtNo2, data.drwtNo3,
      data.drwtNo4, data.drwtNo5, data.drwtNo6,
    ].map(Number);
    const bonus = Number(data.bnusNo);
    if (nums.length === 6 && new Set(nums).size === 6 && !nums.includes(bonus)) {
      return {
        round: Number(data.drwNo),
        drawDate: data.drwNoDate || '',
        numbers: nums.sort((a, b) => a - b),
        bonus,
      };
    }
  }

  const list = data?.data?.list || data?.list || (data?.result ? [data.result] : []);
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const round = Number(item.ltEpsd || item.drwNo);
    if (round !== targetRound) continue;

    const nums = [
      item.tm1WnNo || item.drwtNo1,
      item.tm2WnNo || item.drwtNo2,
      item.tm3WnNo || item.drwtNo3,
      item.tm4WnNo || item.drwtNo4,
      item.tm5WnNo || item.drwtNo5,
      item.tm6WnNo || item.drwtNo6,
    ].map(Number);
    const bonus = Number(item.bnsWnNo || item.bnusNo);
    const rawDate = String(item.ltRflYmd || item.drwNoDate || '');
    const drawDate = /^\d{8}$/.test(rawDate)
      ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`
      : rawDate;

    if (
      Number.isInteger(round) &&
      round > 0 &&
      nums.every((n) => Number.isInteger(n) && n >= 1 && n <= 45) &&
      new Set(nums).size === 6 &&
      Number.isInteger(bonus) &&
      bonus >= 1 &&
      bonus <= 45 &&
      !nums.includes(bonus)
    ) {
      return { round, drawDate, numbers: nums.sort((a, b) => a - b), bonus };
    }
  }
  return null;
}

async function fetchRound(round) {
  const errors = [];
  for (const buildUrl of ROUND_ENDPOINTS) {
    const url = buildUrl(round);
    try {
      const upstream = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LottoProxy/1.0)' },
      });
      if (!upstream.ok) {
        errors.push(`${url} -> HTTP ${upstream.status}`);
        continue;
      }
      const json = await upstream.json();
      const record = normalizeRecord(json, round);
      if (record) {
        return { record, sourceUrl: url };
      }
      errors.push(`${url} -> round ${round} not found in payload`);
    } catch (e) {
      errors.push(`${url} -> ${e.message}`);
    }
  }
  return { record: null, errors };
}

export default async function handler(req, res) {
  const round = parseInt(req.query.round, 10);
  if (!Number.isInteger(round) || round < 1) {
    return res.status(400).json({ error: 'Invalid round parameter' });
  }

  const result = await fetchRound(round);
  if (!result.record) {
    return res.status(502).json({
      error: 'Failed to fetch valid draw record from DHLottery',
      details: result.errors,
    });
  }

  res.setHeader('Cache-Control', 's-maxage=86400, stale-while-revalidate');
  return res.status(200).json({
    ...result.record,
    sourceUrl: result.sourceUrl,
  });
}
