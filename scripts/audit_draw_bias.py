"""Reproducible exploratory audit. Python 3 standard library, read only."""
import argparse
import hashlib
import json
import math
import random
from datetime import date, timedelta
from pathlib import Path


DATA = Path(__file__).resolve().parents[1] / "data" / "lotto_draws.json"
FIRST, LAST = 500, 1254
N = LAST - FIRST + 1


def validate(snapshot):
    rows = snapshot["records"]
    expected = dict(status="complete", startRound=FIRST, endRound=LAST,
                    expectedCount=N, actualCount=N, missingRounds=[], conflictRounds=[])
    if any(snapshot.get(k) != v for k, v in expected.items()) or len(rows) != N:
        raise ValueError("Expected complete 500..1254 snapshot without conflicts")
    for i, row in enumerate(rows):
        main = row["numbers"]
        numbers = main + [row["bonus"]]
        if (type(row["round"]) is not int or row["round"] != FIRST + i
                or row["drawDate"] != (date(2012, 6, 30) + timedelta(weeks=i)).isoformat()
                or len(main) != 6 or any(type(x) is not int or not 1 <= x <= 45 for x in numbers)
                or len(set(numbers)) != 7 or main != sorted(main)):
            raise ValueError(f"Invalid record at expected round {FIRST + i}")
    digest = hashlib.sha256(json.dumps(rows, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    if digest != snapshot["sha256"]:
        raise ValueError("Snapshot digest mismatch")
    return rows


def audit(rows, trials, seed):
    counts = [0] * 45
    for row in rows:
        for number in row["numbers"]:
            counts[number - 1] += 1
    # Fixed total makes sum of squared counts equivalent to squared deviations.
    def metrics(c):
        return sum(x*x for x in c), max(c), max(c) - min(c)

    observed = metrics(counts)
    hits = [0, 0, 0]
    rng = random.Random(seed)
    balls = list(range(45))
    for _ in range(trials):
        simulated = [0] * 45
        for _ in rows:
            for ball in rng.sample(balls, 6):
                simulated[ball] += 1
        for i, value in enumerate(metrics(simulated)):
            hits[i] += value >= observed[i]
    tests = {}
    for i, name in enumerate(("sum_squared_counts", "maximum", "range")):
        p = (hits[i] + 1) / (trials + 1)
        tests[name] = dict(observed=observed[i], hits=hits[i], p_mc=p,
                           mc_se_approx=math.sqrt(p * (1 - p) / trials))
    return dict(rounds=len(rows), seed=seed, trials=trials, main_counts_1_to_45=counts,
                exploratory_tests=tests, physics_identified=False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--trials", type=int, default=2000)
    parser.add_argument("--seed", type=int, default=1254)
    parser.add_argument("--data", type=Path, default=DATA)
    args = parser.parse_args()
    if args.trials < 1:
        parser.error("--trials must be positive")
    snapshot = json.loads(args.data.read_text(encoding="utf-8"))
    result = audit(validate(snapshot), args.trials, args.seed)
    result["records_sha256"] = snapshot["sha256"]
    print(json.dumps(result, indent=2))
