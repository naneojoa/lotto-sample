/**
 * Vercel Serverless Function: DHLottery API Proxy
 * Solves CORS when fetching official Lotto 6/45 draw results in production.
 * Endpoint: /api/lotto?round=1150
 */
export default async function handler(req, res) {
  const round = parseInt(req.query.round, 10);
  if (!round || round < 1) {
    return res.status(400).json({ error: 'Invalid round parameter' });
  }

  try {
    const upstream = await fetch(
      `https://www.dhlottery.co.kr/common.do?method=getLottoNumber&drwNo=${round}`
    );
    const data = await upstream.json();
    res.setHeader('Cache-Control', 's-maxage=86400, stale-while-revalidate');
    return res.status(200).json(data);
  } catch (err) {
    return res.status(502).json({ error: 'Failed to fetch from DHLottery', detail: err.message });
  }
}
