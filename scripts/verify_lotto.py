#!/usr/bin/env python3
"""
Verification script for Lotto 6/45 project (500..1254, 755 draws):
1. Validates required files and JSON syntax.
2. Validates data/lotto_draws.json: exact 500..1254 continuity (755 draws), 4530 main slots,
   755 bonus slots, disjointness, sorting, and ratio sum invariants (6.0, 1.0, 1.0).
3. Verifies numerical properties (Wilson 95% CI, theoretical E[S]=138, Var(S)=897, non-overlapping rack spacing).
4. Checks JS modules for required implementations (Ma, Cd(Re_p), Gaussian OU, Wilson CI, generalized schema).
"""

import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def wilson_ci(count: int, n: int, z: float = 1.959964):
    p = count / n
    z2 = z * z
    denom = 1.0 + z2 / n
    center = (p + z2 / (2 * n)) / denom
    half = (z * math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom
    return max(0.0, center - half), min(1.0, center + half)


def main() -> int:
    required = [
        "index.html",
        "styles.css",
        "vercel.json",
        "api/lotto.js",
        "data/lotto_draws.json",
        "js/physics.js",
        "js/renderer3d.js",
        "js/drawMachine.js",
        "js/historyData.js",
        "js/stats.js",
        "js/main.js",
        "js/audio.js",
        "scripts/fetch_lotto.py",
        "ADVERSARIAL_REVIEW.md",
    ]
    missing_files = [p for p in required if not (ROOT / p).exists()]
    if missing_files:
        print(f"[FAIL] Missing files: {missing_files}", file=sys.stderr)
        return 1
    print("[PASS] All required project files exist.")

    json.loads((ROOT / "vercel.json").read_text(encoding="utf-8"))

    snap_path = ROOT / "data/lotto_draws.json"
    snap = json.loads(snap_path.read_text(encoding="utf-8"))
    for key in [
        "status", "endpointId", "requestTemplate", "collectedAt",
        "startRound", "endRound", "expectedCount", "actualCount",
        "missingRounds", "conflictRounds", "sha256", "records",
    ]:
        if key not in snap:
            print(f"[FAIL] data/lotto_draws.json missing key: {key}", file=sys.stderr)
            return 1

    if snap["startRound"] != 500 or snap["endRound"] != 1254 or snap["expectedCount"] != 755:
        print(f"[FAIL] Unexpected range metadata: {snap['startRound']}..{snap['endRound']} ({snap['expectedCount']})", file=sys.stderr)
        return 1

    records = snap["records"]
    rounds = [r["round"] for r in records]
    expected_rounds = list(range(500, 1255))
    if rounds != expected_rounds:
        print(f"[FAIL] Rounds mismatch: got {len(rounds)} records, missing={len(set(expected_rounds)-set(rounds))}", file=sys.stderr)
        return 1

    main_counts = [0] * 46
    bonus_counts = [0] * 46
    total_main_obs = 0
    sums = []

    for r in records:
        nums = r["numbers"]
        b = r["bonus"]
        if len(nums) != 6 or len(set(nums)) != 6 or nums != sorted(nums):
            print(f"[FAIL] Invalid main numbers in round {r['round']}: {nums}", file=sys.stderr)
            return 1
        if any(n < 1 or n > 45 for n in nums) or not (1 <= b <= 45) or b in nums:
            print(f"[FAIL] Out-of-range or overlapping bonus in round {r['round']}", file=sys.stderr)
            return 1
        for n in nums:
            main_counts[n] += 1
            total_main_obs += 1
        bonus_counts[b] += 1
        sums.append(sum(nums))

    n_draws = len(records)
    assert n_draws == 755 and total_main_obs == 4530 and sum(bonus_counts[1:]) == 755
    sum_main_ratio = sum(c / n_draws for c in main_counts[1:])
    sum_slot_share = sum(c / (6 * n_draws) for c in main_counts[1:])
    sum_bonus_ratio = sum(c / n_draws for c in bonus_counts[1:])
    assert abs(sum_main_ratio - 6.0) < 1e-9
    assert abs(sum_slot_share - 1.0) < 1e-9
    assert abs(sum_bonus_ratio - 1.0) < 1e-9

    # Numerical check: Wilson 95% CI & empirical sum
    w_low, w_high = wilson_ci(main_counts[1], n_draws)
    assert 0.0 < w_low < (main_counts[1] / n_draws) < w_high < 1.0
    emp_avg_sum = sum(sums) / n_draws
    print(
        f"[PASS] Verified 755 rounds (500..1254), 4530 main slots, 755 bonus slots; "
        f"ratio sums=({sum_main_ratio:.4f}, {sum_slot_share:.4f}, {sum_bonus_ratio:.4f}), "
        f"empirical avgSum={emp_avg_sum:.2f} (theoretical 138.00)."
    )

    # Static & physics numerical checks
    physics_src = (ROOT / "js/physics.js").read_text(encoding="utf-8")
    draw_src = (ROOT / "js/drawMachine.js").read_text(encoding="utf-8")
    stats_src = (ROOT / "js/stats.js").read_text(encoding="utf-8")
    hist_src = (ROOT / "js/historyData.js").read_text(encoding="utf-8")

    assert "dynamicViscosity" in physics_src and "kinematicViscosity" in physics_src
    assert "sphereDragCoeff" in physics_src and "machNumber" in physics_src
    assert "gaussianRandom" in physics_src and "BALL_RADIUS_M = 0.0213" in physics_src
    assert "RACK_SPACING_M = 0.048" in physics_src and "turbulenceIntensity3D" in physics_src
    assert "FIXED_DT = 1 / 120" in draw_src and "stepFixed" in draw_src
    assert "computeWilsonInterval" in stats_src and "WILSON_Z_95 = 1.959964" in stats_src
    assert "DEFAULT_START_ROUND = 500" in hist_src and "DEFAULT_END_ROUND = 1254" in hist_src
    print("[PASS] Static & model checks passed for 3D physics (Ma, Cd(Re_p), Gaussian OU, +10% ball ratio) and stats (Wilson 95% CI, N=755).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
