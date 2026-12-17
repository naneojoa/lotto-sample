import { LottoPhysicsEngine, getBallColor } from './physics.js';
import { Lotto3DRenderer } from './renderer3d.js';
import { LottoAudio } from './audio.js';
import { DrawStateMachine, DRAW_PHASES } from './drawMachine.js';
import {
  DEFAULT_START_ROUND,
  DEFAULT_END_ROUND,
  loadOfficialSnapshot,
  saveOfficialSnapshot,
  buildSnapshotMeta,
  loadSimHistory,
  addSimHistory,
  clearSimHistory,
  parseLottoCSV,
  parseLottoJSON,
  fetchRoundFromApi,
} from './historyData.js';
import { analyzeDataset, generateCandidateSets, THEORETICAL } from './stats.js';

const container3D = document.getElementById('lotto-3d-container');
const renderer3D = new Lotto3DRenderer(container3D);
const btnStart = document.getElementById('btn-start');
const btnReset = document.getElementById('btn-reset');
const btnMute = document.getElementById('btn-mute');
const phaseLabel = document.getElementById('phase-label');
const phaseDot = document.getElementById('phase-dot');
const valveBadge = document.getElementById('valve-badge');
const mainTray = document.getElementById('main-tray');
const bonusTray = document.getElementById('bonus-tray');

const hudRho = document.getElementById('hud-rho');
const hudMu = document.getElementById('hud-mu');
const hudNu = document.getElementById('hud-nu');
const hudRe = document.getElementById('hud-re');
const hudMa = document.getElementById('hud-ma');
const hudTurb = document.getElementById('hud-turb');
const hudSpeed = document.getElementById('hud-speed');

const physics = new LottoPhysicsEngine();
const audio = new LottoAudio();
const machine = new DrawStateMachine(physics, audio, {
  onStateChange: renderMachineState,
  onCompleted: (result) => {
    const updated = addSimHistory(result);
    renderSimHistory(updated);
  },
});

let officialSnapshot = null;
let precomputedAudit = null;
let simHistory = loadSimHistory();
let currentAnalysis = analyzeDataset([]);

function createBallBadge(num, isBonus = false) {
  const colors = getBallColor(num);
  const el = document.createElement('span');
  el.className = 'mini-ball';
  el.textContent = String(num);
  el.style.background = `radial-gradient(circle at 30% 30%, ${colors.highlight}, ${colors.main})`;
  if (isBonus) {
    el.style.outline = '2px solid #f59e0b';
  }
  return el;
}

function renderMachineState(state) {
  phaseLabel.textContent = state.label;
  phaseDot.className = 'phase-dot';
  if (state.phase === DRAW_PHASES.COMPLETED) {
    phaseDot.classList.add('completed');
  } else if (state.phase !== DRAW_PHASES.IDLE) {
    phaseDot.classList.add('active');
  }

  const tubeLabels = {
    IDLE: '추첨관: 상단 대기 (닫힘)',
    LOWERING: '추첨관: 포획 구역 하강 중',
    SUCTION: '추첨관: 흡입 포획 중',
    CAPTURED_TRAVEL: '추첨관: 포획 공 상승 · 관 복귀 중',
    RAISING: '추첨관: 상단 대기 위치 복귀 중',
  };
  valveBadge.textContent = tubeLabels[physics.tubeState] || '추첨관: 대기';
  valveBadge.className = `valve-badge ${physics.tubeState === 'SUCTION' ? 'open' : 'closed'}`;

  btnStart.disabled =
    state.phase !== DRAW_PHASES.IDLE && state.phase !== DRAW_PHASES.COMPLETED;

  const mainSlots = mainTray.querySelectorAll('.ball-slot');
  mainSlots.forEach((slot, idx) => {
    const num = state.mainNumbers[idx];
    if (num !== undefined) {
      const c = getBallColor(num);
      slot.className = 'ball-slot filled';
      slot.textContent = String(num);
      slot.style.background = `radial-gradient(circle at 30% 30%, ${c.highlight}, ${c.main})`;
    } else {
      slot.className = 'ball-slot empty';
      slot.textContent = String(idx + 1);
      slot.style.background = '';
    }
  });

  const bonusSlot = bonusTray.querySelector('.ball-slot');
  if (state.bonusNumber !== null) {
    const c = getBallColor(state.bonusNumber);
    bonusSlot.className = 'ball-slot filled bonus';
    bonusSlot.textContent = String(state.bonusNumber);
    bonusSlot.style.background = `radial-gradient(circle at 30% 30%, ${c.highlight}, ${c.main})`;
  } else {
    bonusSlot.className = 'ball-slot empty bonus';
    bonusSlot.textContent = 'B';
    bonusSlot.style.background = '';
  }
}

function updateTelemetryHUD() {
  const t = physics.telemetry;
  hudRho.textContent = `${t.airDensity.toFixed(3)} kg/m³`;
  hudMu.textContent = `${t.dynamicViscosity.toExponential(2)} Pa·s`;
  hudNu.textContent = `${t.kinematicViscosity.toExponential(2)} m²/s`;
  hudRe.textContent = Math.round(t.reynoldsNumber).toLocaleString();
  hudMa.textContent = `${t.machNumber.toFixed(3)} ${t.machNumber < 0.3 ? '(저마하)' : '(고마하)'}`;
  hudTurb.textContent = `${(t.turbulenceIntensity3D * 100).toFixed(1)}%`;
  hudSpeed.textContent = `${t.avgBallSpeedMs.toFixed(2)} m/s`;

  const tubeLabels = {
    IDLE: '추첨관: 상단 대기 (닫힘)',
    LOWERING: '추첨관: 포획 구역 하강 중',
    SUCTION: '추첨관: 흡입 포획 중',
    CAPTURED_TRAVEL: '추첨관: 포획 공 상승 · 관 복귀 중',
    RAISING: '추첨관: 상단 대기 위치 복귀 중',
  };
  valveBadge.textContent = tubeLabels[physics.tubeState] || '추첨관: 대기';
  valveBadge.className = `valve-badge ${physics.tubeState === 'SUCTION' ? 'open' : 'closed'}`;
}

let lastTs = performance.now();
function animate(now) {
  const dt = Math.min((now - lastTs) / 1000, 0.05);
  lastTs = now;

  machine.update(dt);
  renderer3D.render(physics, dt);
  updateTelemetryHUD();

  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);

btnStart.addEventListener('click', () => machine.start());
btnReset.addEventListener('click', () => machine.reset());

btnMute.addEventListener('click', () => {
  audio.init();
  const nextMuted = !audio.muted;
  audio.setMuted(nextMuted);
  btnMute.textContent = nextMuted ? '🔇 음소거' : '🔊 소리 켜짐';
});

document.querySelectorAll('.speed-group .btn-chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.speed-group .btn-chip').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    machine.setSpeed(Number(btn.dataset.speed));
  });
});

function bindTuner(id, valId, paramKey) {
  const input = document.getElementById(id);
  const valEl = document.getElementById(valId);
  input.addEventListener('input', () => {
    const v = parseFloat(input.value);
    physics.params[paramKey] = v;
    valEl.textContent = String(v);
  });
}
bindTuner('param-blower', 'val-blower', 'blowerSpeedMs');
bindTuner('param-turb', 'val-turb', 'turbulenceGain');
bindTuner('param-temp', 'val-temp', 'temperatureC');
bindTuner('param-press', 'val-press', 'pressureHpa');

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach((c) => c.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(btn.dataset.tab).classList.add('active');
  });
});

function getSelectedRange() {
  const val = document.getElementById('range-preset')?.value || '500-1254';
  const [s, e] = val.split('-').map(Number);
  return { startRound: s || DEFAULT_START_ROUND, endRound: e || DEFAULT_END_ROUND };
}

function renderAnalytics() {
  const records = officialSnapshot?.records || [];
  const { startRound, endRound } = getSelectedRange();
  currentAnalysis = analyzeDataset(records, startRound, endRound);

  const summaryEl = document.getElementById('dataset-summary');
  const badgeEl = document.getElementById('dataset-source-badge');
  const metaEl = document.getElementById('dataset-meta');

  if (currentAnalysis.totalRounds === 0) {
    summaryEl.textContent = `공식 데이터 미수집 (0 / ${currentAnalysis.expectedCount}회)`;
    badgeEl.textContent = officialSnapshot?.status === 'failed' ? '수집 실패' : '미수집';
    badgeEl.className = 'badge-sample';
    metaEl.textContent = officialSnapshot?.error || 'CSV/JSON 파일을 업로드하거나 API 동기화를 실행하세요.';
  } else {
    const missingCount = currentAnalysis.missingRounds.length;
    summaryEl.textContent = `${currentAnalysis.minRound}회 ~ ${currentAnalysis.maxRound}회 (${currentAnalysis.totalRounds} / ${currentAnalysis.expectedCount}회)`;
    if (currentAnalysis.isComplete) {
      badgeEl.textContent = `${currentAnalysis.expectedCount}회 완전`;
      badgeEl.className = 'badge-real';
    } else {
      badgeEl.textContent = `부분/누락 (${missingCount}회 누락)`;
      badgeEl.className = 'badge-sample';
    }
    const ts = officialSnapshot?.collectedAt ? new Date(officialSnapshot.collectedAt).toLocaleString('ko-KR') : '-';
    const src = officialSnapshot?.officialPageUrl || officialSnapshot?.endpointId || '-';
    metaEl.textContent = `출처: ${src} · 기준시각: ${ts}`;
  }

  document.getElementById('stat-avg-sum').textContent =
    currentAnalysis.totalRounds > 0 ? currentAnalysis.avgSum.toFixed(1) : '-';
  document.getElementById('stat-avg-odd').textContent =
    currentAnalysis.totalRounds > 0 ? `${(currentAnalysis.avgOddRatio * 100).toFixed(2)}%` : '-';
  document.getElementById('stat-avg-high').textContent =
    currentAnalysis.totalRounds > 0 ? `${(currentAnalysis.avgHighRatio * 100).toFixed(2)}%` : '-';
  document.getElementById('stat-avg-consec').textContent =
    currentAnalysis.totalRounds > 0 ? `${currentAnalysis.avgConsecutive.toFixed(2)}쌍` : '-';

  renderBiasAuditBox(startRound, endRound);
  renderCandidateSets();
  renderHotCold();
  renderFreqChart();
  renderStatsTable();
  renderOfficialHistory();
}

function renderBiasAuditBox(startRound, endRound) {
  const box = document.getElementById('bias-audit-box');
  if (!box) return;

  const matchesHash =
    precomputedAudit &&
    officialSnapshot?.sha256 &&
    officialSnapshot.sha256 === precomputedAudit.records_sha256;
  const matchesRange =
    startRound === 500 &&
    endRound === 1254 &&
    currentAnalysis.totalRounds === 755 &&
    currentAnalysis.isComplete;

  if (!matchesHash || !matchesRange) {
    box.innerHTML =
      '<strong>사전 편향 감사:</strong> 현재 선택된 범위 또는 업로드 데이터는 사전 감사 해시·기준 범위(500~1254회 755건)와 일치하지 않아 이전 결과를 재사용하지 않습니다. (브라우저 내 반복 실험 미실행)';
    return;
  }

  const t = precomputedAudit.exploratory_tests;
  box.innerHTML = `<strong>사전 편향 감사 (Monte Carlo ${precomputedAudit.trials}회, seed=${precomputedAudit.seed}):</strong>
    제곱합 <code>${t.sum_squared_counts.observed.toLocaleString()}</code> (p≈${t.sum_squared_counts.p_mc.toFixed(3)}) ·
    최대 <code>${t.maximum.observed}</code> (p≈${t.maximum.p_mc.toFixed(3)}) ·
    차이 <code>${t.range.observed}</code> (p≈${t.range.p_mc.toFixed(3)}) ·
    <code>physics_identified=${precomputedAudit.physics_identified}</code> —
    관측 빈도만으로 지속적 번호 편향이나 물리 기류 역추정을 입증할 수 없습니다.`;
}

function renderCandidateSets() {
  const container = document.getElementById('optimal-list');
  const failBox = document.getElementById('optimal-failures');
  const modeSelect = document.getElementById('gen-mode');
  const filterCheckbox = document.getElementById('gen-filter');
  const rawMode = modeSelect.value;

  const isBaseline = rawMode === 'uniform_baseline';
  filterCheckbox.disabled = isBaseline;
  if (isBaseline) {
    filterCheckbox.checked = false;
  }

  const mode = isBaseline ? 'uniform' : rawMode;
  const useBalanceFilter = isBaseline ? false : filterCheckbox.checked;

  container.innerHTML = '';
  failBox.hidden = true;
  failBox.textContent = '';

  if (mode === 'empirical' && currentAnalysis.totalRounds === 0) {
    container.innerHTML = '<p class="empty-msg">경험 비중 추출을 위해서는 먼저 선택한 범위의 공식 데이터를 로드하거나 업로드해야 합니다. (균등 무작위 모드는 데이터 없이도 동작합니다.)</p>';
    return;
  }

  const { sets, failures } = generateCandidateSets(currentAnalysis, {
    mode,
    count: 5,
    useBalanceFilter,
  });

  sets.forEach((cand, idx) => {
    const row = document.createElement('div');
    row.className = 'optimal-row';

    const ballsDiv = document.createElement('div');
    ballsDiv.className = 'mini-balls';
    const label = document.createElement('span');
    label.className = 'meta-tag';
    label.textContent = `조합${idx + 1}`;
    label.style.marginRight = '4px';
    ballsDiv.appendChild(label);

    cand.numbers.forEach((n) => ballsDiv.appendChild(createBallBadge(n)));

    const meta = document.createElement('span');
    meta.className = 'meta-tag';
    meta.textContent = `합 ${cand.sum} · 홀${cand.oddCount}:짝${6 - cand.oddCount} · 고${cand.highCount}:저${6 - cand.highCount}`;

    row.appendChild(ballsDiv);
    row.appendChild(meta);
    container.appendChild(row);
  });

  if (failures.length > 0) {
    failBox.hidden = false;
    failBox.textContent = `주의: 요청한 5개 중 ${failures.length}개 조합이 제약 조건 내 생성에 실패했습니다 (${failures[0].reason}).`;
  }
}

function renderHotCold() {
  const hotEl = document.getElementById('hot-list');
  const coldEl = document.getElementById('cold-list');
  hotEl.innerHTML = '';
  coldEl.innerHTML = '';

  if (currentAnalysis.totalRounds === 0) return;

  currentAnalysis.hotMain.forEach((item) => {
    const b = createBallBadge(item.num);
    b.title = `${item.num}번: 본번호 ${item.mainCount}회 (${(item.mainPerDrawRatio * 100).toFixed(1)}%)`;
    hotEl.appendChild(b);
  });

  currentAnalysis.coldMain.forEach((item) => {
    const b = createBallBadge(item.num);
    b.title = `${item.num}번: 본번호 ${item.mainCount}회 (${(item.mainPerDrawRatio * 100).toFixed(1)}%)`;
    coldEl.appendChild(b);
  });
}

function renderFreqChart() {
  const chart = document.getElementById('freq-chart');
  const cCtx = chart.getContext('2d');
  const w = chart.width;
  const h = chart.height;
  cCtx.clearRect(0, 0, w, h);

  const sumCheckEl = document.getElementById('ratio-sums-check');
  if (currentAnalysis.totalRounds === 0) {
    sumCheckEl.textContent = '데이터가 로드되면 1~45 경험 비율 합계 검증(회당포함합=6.000, 슬롯비중합=1.000, 보너스합=1.000)이 표시됩니다.';
    return;
  }

  const sc = currentAnalysis.sumsCheck;
  sumCheckEl.textContent =
    `합계 검증: Σ(cₙ/N)=${sc.mainPerDrawRatioSum.toFixed(4)} (이론 6.0) · ` +
    `Σ(cₙ/6N)=${sc.mainSlotShareSum.toFixed(4)} (이론 1.0) · ` +
    `Σ(bₙ/N)=${sc.bonusPerDrawRatioSum.toFixed(4)} (이론 1.0)`;

  const stats = currentAnalysis.numberStats;
  const maxVal = Math.max(THEORETICAL.mainInclusionProb * 1.4, ...stats.map((s) => s.mainPerDrawRatio));
  const barW = (w - 24) / 45;

  // Theoretical 6/45 baseline
  const baseY = h - 20 - (THEORETICAL.mainInclusionProb / maxVal) * (h - 32);
  cCtx.strokeStyle = 'rgba(248, 250, 252, 0.45)';
  cCtx.setLineDash([4, 4]);
  cCtx.beginPath();
  cCtx.moveTo(12, baseY);
  cCtx.lineTo(w - 12, baseY);
  cCtx.stroke();
  cCtx.setLineDash([]);

  stats.forEach((s, i) => {
    const barH = (s.mainPerDrawRatio / maxVal) * (h - 32);
    const x = 12 + i * barW;
    const y = h - 20 - barH;
    const colors = getBallColor(s.num);

    cCtx.fillStyle = colors.main;
    cCtx.fillRect(x + 1, y, Math.max(3, barW - 2), barH);

    if (s.num === 1 || s.num % 5 === 0) {
      cCtx.fillStyle = '#94a3b8';
      cCtx.font = '10px system-ui';
      cCtx.textAlign = 'center';
      cCtx.fillText(String(s.num), x + barW / 2, h - 6);
    }
  });
}

function renderStatsTable() {
  const tbody = document.getElementById('stats-table-body');
  tbody.innerHTML = '';
  if (currentAnalysis.totalRounds === 0) return;

  for (const s of currentAnalysis.numberStats) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><strong>${s.num}</strong></td>
      <td>${s.mainCount}</td>
      <td>${(s.mainPerDrawRatio * 100).toFixed(2)}% [${(s.mainLower95 * 100).toFixed(1)}~${(s.mainUpper95 * 100).toFixed(1)}%]</td>
      <td>${(s.mainSlotShare * 100).toFixed(2)}%</td>
      <td>${(s.bonusPerDrawRatio * 100).toFixed(2)}%</td>
    `;
    tbody.appendChild(tr);
  }
}

function renderSimHistory(list) {
  const el = document.getElementById('sim-history-list');
  el.innerHTML = '';
  if (!list.length) {
    el.innerHTML = '<p class="empty-msg">아직 시뮬레이터로 추첨한 이력이 없습니다.</p>';
    return;
  }

  list.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = 'history-item';

    const left = document.createElement('div');
    left.className = 'mini-balls';
    const tag = document.createElement('span');
    tag.className = 'meta-tag';
    tag.textContent = `#${list.length - idx}`;
    left.appendChild(tag);
    item.numbers.forEach((n) => left.appendChild(createBallBadge(n)));
    const plus = document.createElement('span');
    plus.textContent = '+';
    plus.className = 'meta-tag';
    left.appendChild(plus);
    left.appendChild(createBallBadge(item.bonus, true));

    const time = document.createElement('span');
    time.className = 'meta-tag';
    time.textContent = new Date(item.timestamp).toLocaleTimeString('ko-KR');

    row.appendChild(left);
    row.appendChild(time);
    el.appendChild(row);
  });
}

function renderOfficialHistory() {
  const el = document.getElementById('official-history-list');
  el.innerHTML = '';
  const records = officialSnapshot?.records || [];
  if (!records.length) {
    el.innerHTML = '<p class="empty-msg">수집/업로드된 공식 회차 데이터가 없습니다.</p>';
    return;
  }

  const recent = [...records].slice(-30).reverse();
  recent.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'history-item';

    const roundLabel = document.createElement('span');
    roundLabel.className = 'meta-tag';
    roundLabel.textContent = `${item.round}회${item.drawDate ? ` (${item.drawDate})` : ''}`;

    const balls = document.createElement('div');
    balls.className = 'mini-balls';
    item.numbers.forEach((n) => balls.appendChild(createBallBadge(n)));
    const plus = document.createElement('span');
    plus.textContent = '+';
    plus.className = 'meta-tag';
    balls.appendChild(plus);
    balls.appendChild(createBallBadge(item.bonus, true));

    row.appendChild(roundLabel);
    row.appendChild(balls);
    el.appendChild(row);
  });
}

document.getElementById('btn-regen-optimal').addEventListener('click', renderCandidateSets);
document.getElementById('gen-mode').addEventListener('change', renderCandidateSets);
document.getElementById('gen-filter').addEventListener('change', renderCandidateSets);
document.getElementById('range-preset').addEventListener('change', renderAnalytics);

document.getElementById('btn-clear-sim').addEventListener('click', () => {
  simHistory = clearSimHistory();
  renderSimHistory(simHistory);
});

document.getElementById('data-upload').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    let parsed;
    if (file.name.toLowerCase().endsWith('.json')) {
      parsed = parseLottoJSON(text);
    } else {
      parsed = parseLottoCSV(text);
    }

    if (parsed.records.length === 0) {
      alert(`유효한 회차 레코드가 없습니다. (거부된 행: ${parsed.rejectedCount}건)`);
      return;
    }

    officialSnapshot = saveOfficialSnapshot(
      buildSnapshotMeta(parsed.records, {
        endpointId: `upload:${file.name}`,
        collectedAt: parsed.meta?.collectedAt || new Date().toISOString(),
      })
    );
    renderAnalytics();
    alert(
      `${parsed.records.length}개 회차를 로드했습니다. (유효 범위: ${officialSnapshot.actualCount}/${officialSnapshot.expectedCount}회, 거부: ${parsed.rejectedCount}건, 중복 정리: ${parsed.duplicateRounds}건)`
    );
  } catch (err) {
    alert(`파일 파싱 오류: ${err.message}`);
  }
});

document.getElementById('btn-api-sync').addEventListener('click', async () => {
  const btn = document.getElementById('btn-api-sync');
  btn.disabled = true;
  btn.textContent = '동기화 중...';
  try {
    const { startRound, endRound } = getSelectedRange();
    const newRecords = [...(officialSnapshot?.records || [])];
    const existingSet = new Set(newRecords.map((x) => x.round));
    for (let r = startRound; r <= endRound; r++) {
      if (!existingSet.has(r)) {
        try {
          const { record } = await fetchRoundFromApi(r);
          newRecords.push(record);
          existingSet.add(r);
        } catch {
          // Record remains missing and will be surfaced in missingRounds
        }
      }
    }

    if (newRecords.length > 0) {
      officialSnapshot = saveOfficialSnapshot(
        buildSnapshotMeta(newRecords, {
          startRound,
          endRound,
          endpointId: '/api/lotto',
          collectedAt: new Date().toISOString(),
        })
      );
      renderAnalytics();
      alert(`동기화 완료: ${officialSnapshot.actualCount}/${officialSnapshot.expectedCount}회 (누락 ${officialSnapshot.missingRounds.length}회)`);
    } else {
      alert('로컬 정적 서버에서는 /api/lotto가 비활성화되어 있습니다. python3 scripts/fetch_lotto.py 또는 CSV/JSON 업로드를 이용해 주세요.');
    }
  } finally {
    btn.disabled = false;
    btn.textContent = 'API 동기화';
  }
});

// Initialize
renderMachineState({
  phase: DRAW_PHASES.IDLE,
  label: '추첨 대기 (공 정렬 완료)',
  mainNumbers: [],
  bonusNumber: null,
  valveOpen: false,
});
renderSimHistory(simHistory);

Promise.all([
  loadOfficialSnapshot(),
  fetch('./data/bias_audit_summary.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null),
]).then(([snap, audit]) => {
  officialSnapshot = snap;
  precomputedAudit = audit;
  renderAnalytics();
});
