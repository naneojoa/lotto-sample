#!/usr/bin/env python3
"""
동행복권 공식 추첨결과 수집 스크립트 (기본 범위: 500 ~ 1254회, 양끝 포함 755건)
- 기존 정상 스냅샷(data/lotto_draws.json 또는 data/lotto_500.json)의 유효 레코드를 보존합니다.
- 동일 회차에 서로 다른 값이 충돌하면 조용히 덮어쓰지 않고 conflictRounds에 기록합니다.
- Content-Type, JSON 스키마, 회차/추첨일/번호/보너스 정합성을 검증하며 차단 시 우회하지 않습니다.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

USER_AGENT = "Mozilla/5.0 (compatible; LottoSnapshotFetcher/2.0)"
TIMEOUT_SEC = 10
MAX_RETRIES = 2

CANDIDATE_ENDPOINTS = [
    ("selectPstLt645InfoNew", "https://www.dhlottery.co.kr/lt645/selectPstLt645InfoNew.do?srchLtEpsd={round}"),
    ("selectPstLt645Info", "https://www.dhlottery.co.kr/lt645/selectPstLt645Info.do?srchLtEpsd={round}"),
]


def http_get_json(url: str) -> Tuple[int, str, Any]:
    last_err: Optional[Exception] = None
    for attempt in range(MAX_RETRIES + 1):
        try:
            req = urllib.request.Request(
                url,
                headers={"User-Agent": USER_AGENT, "Accept": "application/json, text/plain, */*"},
            )
            with urllib.request.urlopen(req, timeout=TIMEOUT_SEC) as resp:
                status = resp.status
                ctype = resp.headers.get("Content-Type", "")
                raw = resp.read().decode("utf-8", errors="replace")
                if "text/html" in ctype.lower() or raw.lstrip().startswith("<"):
                    raise ValueError(f"HTML response returned instead of JSON (Content-Type={ctype})")
                data = json.loads(raw)
                return status, ctype, data
        except Exception as e:
            last_err = e
            if attempt < MAX_RETRIES:
                time.sleep(0.3 * (attempt + 1))
    raise RuntimeError(str(last_err))


def validate_record(rno: Any, draw_date: str, nums: List[Any], bonus: Any) -> Optional[Dict[str, Any]]:
    try:
        r_int = int(rno)
        n_ints = [int(x) for x in nums]
        b_int = int(bonus)
    except (TypeError, ValueError):
        return None

    if r_int < 1 or len(n_ints) != 6:
        return None
    if any(n < 1 or n > 45 for n in n_ints) or b_int < 1 or b_int > 45:
        return None
    if len(set(n_ints)) != 6 or b_int in n_ints:
        return None

    clean_date = draw_date.strip()
    if re.fullmatch(r"\d{8}", clean_date):
        clean_date = f"{clean_date[:4]}-{clean_date[4:6]}-{clean_date[6:]}"
    if clean_date and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", clean_date):
        return None

    return {
        "round": r_int,
        "drawDate": clean_date,
        "numbers": sorted(n_ints),
        "bonus": b_int,
    }


def parse_all_records(data: Any) -> List[Dict[str, Any]]:
    if not isinstance(data, dict):
        return []

    candidates = []
    if isinstance(data.get("data"), dict) and isinstance(data["data"].get("list"), list):
        candidates = data["data"]["list"]
    elif isinstance(data.get("list"), list):
        candidates = data["list"]

    out: List[Dict[str, Any]] = []
    for item in candidates:
        if not isinstance(item, dict):
            continue
        rno = item.get("ltEpsd") or item.get("drwNo")
        date = item.get("ltRflYmd") or item.get("drwNoDate") or ""
        nums = [
            item.get("tm1WnNo") or item.get("drwtNo1"),
            item.get("tm2WnNo") or item.get("drwtNo2"),
            item.get("tm3WnNo") or item.get("drwtNo3"),
            item.get("tm4WnNo") or item.get("drwtNo4"),
            item.get("tm5WnNo") or item.get("drwtNo5"),
            item.get("tm6WnNo") or item.get("drwtNo6"),
        ]
        bonus = item.get("bnsWnNo") or item.get("bnusNo")
        rec = validate_record(rno, str(date), nums, bonus)
        if rec:
            out.append(rec)
    return out


def select_working_endpoint(test_round: int = 1100) -> Tuple[Optional[str], Optional[str], List[str]]:
    errors = []
    for name, tpl in CANDIDATE_ENDPOINTS:
        url = tpl.format(round=test_round)
        try:
            _, _, data = http_get_json(url)
            recs = parse_all_records(data)
            if recs:
                return name, tpl, errors
            errors.append(f"{name}: empty or unrecognized JSON schema")
        except Exception as e:
            errors.append(f"{name}: {e}")
    return None, None, errors


def load_existing_records(paths: List[Path], start_round: int, end_round: int) -> Dict[int, Dict[str, Any]]:
    preserved: Dict[int, Dict[str, Any]] = {}
    for p in paths:
        if not p.exists():
            continue
        try:
            snap = json.loads(p.read_text(encoding="utf-8"))
            for item in snap.get("records", []):
                rec = validate_record(item.get("round"), str(item.get("drawDate", "")), item.get("numbers", []), item.get("bonus"))
                if rec and start_round <= rec["round"] <= end_round and rec["round"] not in preserved:
                    preserved[rec["round"]] = rec
        except Exception:
            continue
    return preserved


def main() -> int:
    data_dir = Path(__file__).resolve().parent.parent / "data"
    parser = argparse.ArgumentParser(description="Fetch official Korean Lotto 6/45 draws in [start..end] (default: 500..1254, 755 draws)")
    parser.add_argument("--start", type=int, default=500, help="Start round (default: 500)")
    parser.add_argument("--end", type=int, default=1254, help="End round (default: 1254)")
    parser.add_argument("--out", type=Path, default=data_dir / "lotto_draws.json")
    parser.add_argument("--delay", type=float, default=0.05, help="Delay between requests in seconds")
    args = parser.parse_args()

    if args.start < 1 or args.end < args.start:
        print(f"[FAILED] Invalid range {args.start}..{args.end}", file=sys.stderr)
        return 1

    expected_count = args.end - args.start + 1
    collected_at = dt.datetime.now(dt.timezone.utc).isoformat()

    # Preserve existing valid records in [start..end]
    by_round = load_existing_records([args.out, data_dir / "lotto_500.json"], args.start, args.end)
    preserved_count = len(by_round)
    conflicts: List[Dict[str, Any]] = []

    ep_name, ep_tpl, probe_errors = select_working_endpoint(args.start)
    if not ep_tpl:
        print(f"[FAILED] Endpoint probe failed: {' | '.join(probe_errors)}", file=sys.stderr)
        return 1

    missing_before = [r for r in range(args.start, args.end + 1) if r not in by_round]
    print(f"Preserved {preserved_count}/{expected_count} existing records. Fetching {len(missing_before)} missing rounds via [{ep_name}]...")

    if missing_before:
        cursor = max(missing_before)
        min_missing = min(missing_before)
        while cursor >= min_missing:
            try:
                _, _, data = http_get_json(ep_tpl.format(round=cursor))
                for rec in parse_all_records(data):
                    rno = rec["round"]
                    if not (args.start <= rno <= args.end):
                        continue
                    if rno in by_round:
                        if by_round[rno] != rec:
                            conflicts.append({"round": rno, "existing": by_round[rno], "fetched": rec})
                    else:
                        by_round[rno] = rec
            except Exception:
                pass
            cursor -= 10
            if args.delay > 0:
                time.sleep(args.delay)

        # Fill any remaining gaps individually
        still_missing = [r for r in range(args.start, args.end + 1) if r not in by_round]
        for r in still_missing:
            try:
                _, _, data = http_get_json(ep_tpl.format(round=r))
                for rec in parse_all_records(data):
                    rno = rec["round"]
                    if not (args.start <= rno <= args.end):
                        continue
                    if rno in by_round:
                        if by_round[rno] != rec:
                            conflicts.append({"round": rno, "existing": by_round[rno], "fetched": rec})
                    else:
                        by_round[rno] = rec
            except Exception:
                pass
            if args.delay > 0:
                time.sleep(args.delay)

    records = [by_round[r] for r in sorted(by_round.keys())]
    missing = [r for r in range(args.start, args.end + 1) if r not in by_round]

    status_str = (
        "complete"
        if (len(records) == expected_count and len(missing) == 0 and len(conflicts) == 0)
        else ("partial" if records else "failed")
    )
    records_sha256 = hashlib.sha256(
        json.dumps(records, ensure_ascii=False, sort_keys=True).encode("utf-8")
    ).hexdigest()

    snapshot = {
        "status": status_str,
        "endpointId": ep_name,
        "requestTemplate": ep_tpl,
        "requestParams": {"srchLtEpsd": f"{args.start}..{args.end} (paged by 10)"},
        "officialPageUrl": "https://www.dhlottery.co.kr/lt645/result",
        "collectedAt": collected_at,
        "startRound": args.start,
        "endRound": args.end,
        "expectedCount": expected_count,
        "actualCount": len(records),
        "missingRounds": missing,
        "conflictRounds": conflicts,
        "sha256": records_sha256,
        "error": None if status_str == "complete" else f"Missing {len(missing)}, conflicts {len(conflicts)}",
        "records": records,
    }

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[{status_str.upper()}] Saved {len(records)}/{expected_count} rounds ({args.start}..{args.end}) to {args.out} (conflicts={len(conflicts)}, sha256={records_sha256[:12]}...)")
    return 0 if status_str == "complete" else 2


if __name__ == "__main__":
    raise SystemExit(main())
