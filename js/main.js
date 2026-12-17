import { LottoPhysicsEngine, getBallColor } from './physics.js';
import { LottoAudio } from './audio.js';
import { DrawStateMachine, DRAW_PHASES } from './drawMachine.js';
import {
  loadOfficialDataset,
  saveOfficialDataset,
  loadSimHistory,
  addSimHistory,
  clearSimHistory,
  parseLottoCSV,
  fetchRoundFromApi,
} from './historyData.js';
import { analyzeDataset, generateOptimalCandidates } from './stats.js';

// DOM Elements
const canvas = document.getElementById('lotto-canvas');
const ctx = canvas.getContext('2d');
const btnStart = document.getElementById('btn-start');
const btnReset = document.getElementById('btn-reset');
const btnMute = document.getElementById('btn-mute');
const phaseLabel = document.getElementById('phase-label');
const phaseDot = document.getElementById('phase-dot');
const valveBadge = document.getElementById('valve-badge');
const mainTray = document.getElementById('main-tray');
const bonusTray = document.getElementById('bonus-tray');

// HUD Elements
const hudRho = document.getElementById('hud-rho');
const hudMu = document.getElementById('hud-mu');
const hudRe = document.getElementById('hud-re');
const hudTurb = document.getElementById('hud-turb');
const hudSpeed = document.getElementById('hud-speed');

// Physics & State Machine
const physics = new LottoPhysicsEngine();
const audio = new LottoAudio();
const machine = new DrawStateMachine(physics, audio, {
  onStateChange: renderMachineState,
  onCompleted: (result) => {
    const updated = addSimHistory(result);
    renderSimHistory(updated);
  },
});

let officialDataset = loadOfficialDataset();
let simHistory = loadSimHistory();
let currentAnalysis = analyzeDataset(officialDataset, 500);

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

  valveBadge.textContent = state.valveOpen ? '추첨 밸브: 열림 (흡입 중)' : '추첨 밸브: 닫힘';
  valveBadge.className = `valve-badge ${state.valveOpen ? 'open' : 'closed'}`;

  btnStart.disabled =
    state.phase !== DRAW_PHASES.IDLE && state.phase !== DRAW_PHASES.COMPLETED;

  // Render Main 6 Slots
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

  // Render Bonus Slot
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
  hudMu.textContent = `${t.viscosity.toExponential(2)} Pa·s`;
  hudRe.textContent = Math.round(t.reynoldsNumber).toLocaleString();
  hudTurb.textContent = `${(t.turbulenceIntensity * 100).toFixed(1)}%`;
  hudSpeed.textContent = `${t.avgBallSpeedMs.toFixed(2)} m/s`;
}

// Main 60fps Loop
let lastTs = performance.now();
function animate(now) {
  const dt = Math.min((now - lastTs) / 1000, 0.05);
  lastTs = now;

  machine.update(dt);
  physics.render(ctx, canvas.width, canvas.height);
  updateTelemetryHUD();

  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);

// Controls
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

// Physics Tuners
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

// Tabs
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach((c) => c.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(btn.dataset.tab).classList.add('active');
  });
});

// Analytics & Optimal Numbers UI
function renderAnalytics() {
  currentAnalysis = analyzeDataset(officialDataset, 500);
  const summaryEl = document.getElementById('dataset-summary');
  const badgeEl = document.getElementById('dataset-source-badge');

  summaryEl.textContent = `${currentAnalysis.minRound}회 ~ ${currentAnalysis.maxRound}회 (${currentAnalysis.totalRounds}회분)`;
  const hasReal = officialDataset.some((d) => d.source !== 'sample');
  badgeEl.textContent = hasReal ? '실제/업로드 데이터' : '샘플 데이터';
  badgeEl.className = hasReal ? 'badge-real' : 'badge-sample';

  document.getElementById('stat-avg-sum').textContent = currentAnalysis.avgSum;
  document.getElementById('stat-avg-odd').textContent = `${currentAnalysis.avgOddRatio}%`;
  document.getElementById('stat-avg-consec').textContent = `${currentAnalysis.avgConsecutive}쌍`;

  renderOptimalCandidates();
  renderHotCold();
  renderFreqChart();
  renderOfficialHistory();
}

function renderOptimalCandidates() {
  const container = document.getElementById('optimal-list');
  container.innerHTML = '';
  const candidates = generateOptimalCandidates(currentAnalysis, 5);

  candidates.forEach((cand, idx) => {
    const row = document.createElement('div');
    row.className = 'optimal-row';

    const ballsDiv = document.createElement('div');
    ballsDiv.className = 'mini-balls';
    const label = document.createElement('span');
    label.className = 'meta-tag';
    label.textContent = `안${idx + 1}`;
    label.style.marginRight = '4px';
    ballsDiv.appendChild(label);

    cand.numbers.forEach((n) => ballsDiv.appendChild(createBallBadge(n)));
    const plus = document.createElement('span');
    plus.textContent = '+';
    plus.className = 'meta-tag';
    ballsDiv.appendChild(plus);
    ballsDiv.appendChild(createBallBadge(cand.bonus, true));

    const meta = document.createElement('span');
    meta.className = 'meta-tag';
    meta.textContent = `합 ${cand.sum} · 홀${cand.oddCount}:짝${6 - cand.oddCount}`;

    row.appendChild(ballsDiv);
    row.appendChild(meta);
    container.appendChild(row);
  });
}

function renderHotCold() {
  const hotEl = document.getElementById('hot-list');
  const coldEl = document.getElementById('cold-list');
  hotEl.innerHTML = '';
  coldEl.innerHTML = '';

  currentAnalysis.hotNumbers.forEach((item) => {
    const b = createBallBadge(item.num);
    b.title = `${item.num}번: 1~2등 총 ${item.total12Count}회 출현`;
    hotEl.appendChild(b);
  });

  currentAnalysis.coldNumbers.forEach((item) => {
    const b = createBallBadge(item.num);
    b.title = `${item.num}번: 최근 ${item.gap}회 미출현`;
    coldEl.appendChild(b);
  });
}

function renderFreqChart() {
  const chart = document.getElementById('freq-chart');
  const cCtx = chart.getContext('2d');
  const w = chart.width;
  const h = chart.height;
  cCtx.clearRect(0, 0, w, h);

  const stats = currentAnalysis.numberStats;
  const maxVal = Math.max(1, ...stats.map((s) => s.total12Count));
  const barW = (w - 24) / 45;

  stats.forEach((s, i) => {
    const barH = (s.total12Count / maxVal) * (h - 32);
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
  const recent = [...officialDataset].slice(-30).reverse();

  recent.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'history-item';

    const roundLabel = document.createElement('span');
    roundLabel.className = 'meta-tag';
    roundLabel.textContent = `${item.round}회`;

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

// Event bindings for History & Dataset
document.getElementById('btn-regen-optimal').addEventListener('click', renderOptimalCandidates);
document.getElementById('btn-clear-sim').addEventListener('click', () => {
  simHistory = clearSimHistory();
  renderSimHistory(simHistory);
});

document.getElementById('csv-upload').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const text = await file.text();
  const parsed = parseLottoCSV(text);
  if (parsed.length > 0) {
    officialDataset = saveOfficialDataset(parsed);
    renderAnalytics();
    alert(`${parsed.length}개 회차 데이터를 성공적으로 불러왔습니다.`);
  } else {
    alert('유효한 로또 CSV 형식이 아닙니다. (형식: 회차,1,2,3,4,5,6,보너스)');
  }
});

document.getElementById('btn-api-sync').addEventListener('click', async () => {
  const btn = document.getElementById('btn-api-sync');
  btn.disabled = true;
  btn.textContent = '동기화 중...';
  try {
    const latestKnown = officialDataset[officialDataset.length - 1]?.round || 1150;
    const fetched = [];
    for (let r = latestKnown + 1; r <= latestKnown + 5; r++) {
      try {
        const rec = await fetchRoundFromApi(r);
        fetched.push(rec);
      } catch {
        break;
      }
    }
    if (fetched.length > 0) {
      officialDataset = saveOfficialDataset([...officialDataset, ...fetched]);
      renderAnalytics();
      alert(`${fetched.length}개 최신 회차를 동기화했습니다.`);
    } else {
      alert('로컬 정적 서버에서는 /api/lotto가 비활성화되어 있거나 최신 회차가 없습니다. Vercel 배포 후 사용하거나 CSV 업로드를 이용해 주세요.');
    }
  } finally {
    btn.disabled = false;
    btn.textContent = 'API 동기화';
  }
});

// Initial render
renderMachineState({
  phase: DRAW_PHASES.IDLE,
  label: '추첨 대기 (공 정렬 완료)',
  mainNumbers: [],
  bonusNumber: null,
  valveOpen: false,
});
renderAnalytics();
renderSimHistory(simHistory);
