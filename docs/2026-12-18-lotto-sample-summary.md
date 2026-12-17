---
title: 한국 로또 6/45 3D 물리 추첨 시뮬레이터 & 통계 분석 개발 일지
date: 2026-12-18
tags:
  - lotto-sample
  - threejs
  - physics-simulation
  - statistics
  - vercel
repo: https://github.com/naneojoa/lotto-sample
---

# 한국 로또 6/45 3D 물리 추첨 시뮬레이터 & 500~1254회 통계 분석

## 1. 오늘 구현 및 변경 요약

### A. 3D 물리 추첨 시뮬레이터 (`js/physics.js`, `js/renderer3d.js`, `js/drawMachine.js`)
- **2D → 3D (Three.js / WebGL) 전환**: 투명 아크릴 구형 드럼, 상단 추첨관·밸브 링, 하단 송풍 노즐, 기류 파티클, `OrbitControls` 마우스 회전/줌 구현.
- **공 크기 +10% 및 체적 비율 조정**:
  - 공 반지름 `0.0213 m` (직경 `42.6 mm`), 드럼 반지름 `0.256 m` (직경 `512 mm`) → 45개 공의 드럼 내 체적 점유율 약 `2.60%`.
  - 상단 거치대 `5×3×3` 3D 비중첩 배치 (`RACK_SPACING_M = 0.048 m > 2r`).
- **SI 단위 근사 기체역학 · 열역학 · 난류**:
  - 이상기체 밀도 `ρ = P/(R_a·T)`, 서덜랜드 동적/동점성계수(`μ`, `ν = μ/ρ`), 저마하수 `Ma = |u_max|/a < 0.3` 확인.
  - Schiller-Naumann 구 항력 `Cd(Re_p)`, 3D 마그누스 양력(`ω × w`), 부력 보정 중력, 3D 가우시안 Ornstein-Uhlenbeck 난류, `FIXED_DT = 1/120 s` 고정 타임스텝 적용.
- **방송 템포 상태 머신 & 사운드**: `IDLE → DROPPING → MIXING → DRAWING(6+1) → COMPLETED` 및 Web Audio API 송풍/추첨음(`js/audio.js`).

### B. 500~1254회(755회) 공식 데이터 & 통계 검증 (`scripts/`, `js/stats.js`, `js/historyData.js`)
- **공식 데이터 수집**: `data/lotto_draws.json`에 동행복권 `500~1254회` **755건** 저장 (`status=complete`, `missingRounds=0`, `conflictRounds=0`).
- **통계 산식**: 번호별 경험 비율(`c_n/N`, `c_n/6N`, `b_n/N`), Wilson 95% 신뢰구간(`z=1.959964`), 이론 기준(`6/45`, `1/45`, `E[S]=138`, `SD≈29.95`) 분리 표시.
- **편향 감사 (`scripts/audit_draw_bias.py --trials 2000 --seed 1254`)**:
  - `sum_squared_counts = 459,616` (`p_mc ≈ 0.628`), `maximum = 122` (`p_mc ≈ 0.484`), `range = 38` (`p_mc ≈ 0.733`), `physics_identified = false`.
  - 사전 계산 결과를 `data/bias_audit_summary.json`에 저장하고, UI에서 `records_sha256`·범위가 일치할 때만 표시.
- **조합 탐색기**: 필터·가중치 OFF인 **균등 기준 5게임 (`uniform_baseline`)** 기본 제공 및 1등 확률 `5/8,145,060` 명시.

---

### 2. 실행 검증 결과
- **Node.js 설치**: `~/.local/node/bin/node` (`v22.12.0`) 설치.
- **JS ESM 테스트 (`scripts/test_node.mjs`)**:
  - 테스트 중 `js/drawMachine.js`의 `this.physics.stepFixed` 호출 버그를 발견해 `this.physics.step`으로 수정.
  - 수정 후 `500..1254`/`755..1254` 범위 전환, 무필터 5게임, 고정 RNG 중복 실패 처리, 3D 초기 비중첩·600스텝 수치 안정성 모두 통과.
- **Python 검증 (`scripts/verify_lotto.py`)** 및 **부록 A 오류 입력 실패 테스트** (`invalid_round`, `overlapping_bonus`, `hash_mismatch` → exit code `1`) 모두 통과.

---

### 3. GitHub & Vercel 배포 현황
- **GitHub**: `main` 브랜치 최신 커밋 `c715442`까지 푸시 완료 (`git@github.com:naneojoa/lotto-sample.git`).
- **Vercel**: 로컬 Vercel CLI 인증 정보 없음. Private 저장소 상태에서 커밋 이메일(`naneojoa@gmail.com`)과 Vercel 로그인 계정(`naneojoa1004`) 불일치로 Hobby 플랜 차단 발생 → GitHub 저장소를 **Public**으로 변경 후 Vercel에서 **Redeploy** 필요.
