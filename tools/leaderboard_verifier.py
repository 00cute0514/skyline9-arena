"""Offline booth leaderboard integrity verifier and CSV/Markdown report exporter.

Validates JSON exports produced by the zero-Wi-Fi SKYLINE9 kiosk browser,
checks deterministic SHA-256 integrity tags, flags physically impossible scores
or tampered entries, and exports clean daily booth rankings.
"""

from __future__ import annotations

import argparse
import csv
from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
import re
from typing import Any, Sequence

from tools.balance_config import (
    BalanceProfile,
    default_balance_profile,
    grade_for_score,
    load_balance_json,
)

CALLSIGN_RE = re.compile(r"^[A-Z0-9]{3}$")
MIN_HUMAN_REACTION_MS = 95.0
MAX_PLAUSIBLE_SCORE = 75000
CHECKSUM_SALT = "SKYLINE9-C9-BOOTH-2026"


@dataclass(frozen=True)
class LeaderboardEntry:
    """One verified or candidate player entry from the offline booth wall."""

    entry_id: str
    callsign: str
    score: int
    grade: str
    mean_reaction_ms: float
    accuracy_pct: float
    discipline_pct: float
    peak_combo: int
    clutch_points: int
    recorded_at: str
    checksum: str


@dataclass(frozen=True)
class FlaggedEntry:
    """An entry rejected by integrity or plausibility verification."""

    entry_id: str
    callsign: str
    reasons: tuple[str, ...]


@dataclass(frozen=True)
class VerificationSummary:
    """Aggregate result of verifying a booth leaderboard export."""

    total_records: int
    verified_entries: tuple[LeaderboardEntry, ...]
    flagged_entries: tuple[FlaggedEntry, ...]


def compute_entry_checksum(
    entry_id: str,
    callsign: str,
    score: int,
    mean_reaction_ms: float,
    accuracy_pct: float,
    peak_combo: int,
) -> str:
    """Compute a deterministic 12-hex-char integrity tag shared with the web client."""
    canonical = (
        f"{CHECKSUM_SALT}|{entry_id}|{callsign}|{score}|"
        f"{int(round(mean_reaction_ms))}|{int(round(accuracy_pct * 10))}|{peak_combo}"
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:12]


def parse_entry(raw: dict[str, Any]) -> LeaderboardEntry:
    """Parse a raw JSON object into a LeaderboardEntry."""
    return LeaderboardEntry(
        entry_id=str(raw.get("id", raw.get("entry_id", ""))).strip(),
        callsign=str(raw.get("callsign", "")).strip().upper(),
        score=int(raw.get("score", -1)),
        grade=str(raw.get("grade", "")).strip().upper(),
        mean_reaction_ms=float(raw.get("meanReactionMs", raw.get("mean_reaction_ms", 0.0))),
        accuracy_pct=float(raw.get("accuracyPct", raw.get("accuracy_pct", 0.0))),
        discipline_pct=float(raw.get("disciplinePct", raw.get("discipline_pct", 100.0))),
        peak_combo=int(raw.get("peakCombo", raw.get("peak_combo", 0))),
        clutch_points=int(raw.get("clutchPoints", raw.get("clutch_points", 0))),
        recorded_at=str(raw.get("recordedAt", raw.get("recorded_at", ""))).strip(),
        checksum=str(raw.get("checksum", "")).strip().lower(),
    )


def verify_leaderboard(
    raw_records: Sequence[dict[str, Any]],
    profile: BalanceProfile | None = None,
) -> VerificationSummary:
    """Validate records for schema, checksum integrity, plausibility, and grade alignment."""
    active_profile = profile if profile is not None else default_balance_profile()
    verified: list[LeaderboardEntry] = []
    flagged: list[FlaggedEntry] = []
    seen_ids: set[str] = set()

    for idx, raw in enumerate(raw_records):
        try:
            entry = parse_entry(raw)
        except (TypeError, ValueError) as exc:
            flagged.append(
                FlaggedEntry(
                    entry_id=f"row-{idx}",
                    callsign="???",
                    reasons=(f"Malformed fields: {exc}",),
                )
            )
            continue

        reasons: list[str] = []
        if not entry.entry_id:
            reasons.append("Missing entry_id.")
        elif entry.entry_id in seen_ids:
            reasons.append("Duplicate entry_id.")
        else:
            seen_ids.add(entry.entry_id)

        if not CALLSIGN_RE.match(entry.callsign):
            reasons.append(f"Invalid 3-char callsign '{entry.callsign}'.")

        if entry.score < 0 or entry.score > MAX_PLAUSIBLE_SCORE:
            reasons.append(f"Score {entry.score} outside plausible booth range.")

        if entry.mean_reaction_ms < MIN_HUMAN_REACTION_MS or entry.mean_reaction_ms > 2000.0:
            reasons.append(
                f"Mean reaction {entry.mean_reaction_ms}ms outside human bounds "
                f"[{MIN_HUMAN_REACTION_MS}, 2000]."
            )

        if not (0.0 <= entry.accuracy_pct <= 100.0):
            reasons.append(f"accuracy_pct {entry.accuracy_pct} out of [0, 100].")

        if not (0.0 <= entry.discipline_pct <= 100.0):
            reasons.append(f"discipline_pct {entry.discipline_pct} out of [0, 100].")

        if entry.peak_combo < 0 or entry.peak_combo > 250:
            reasons.append(f"peak_combo {entry.peak_combo} out of bounds.")

        if entry.clutch_points < 0 or entry.clutch_points > entry.score:
            reasons.append("clutch_points cannot exceed total score or be negative.")

        expected_grade = grade_for_score(active_profile, max(0, entry.score)).grade
        if entry.grade != expected_grade:
            reasons.append(f"Grade mismatch: got '{entry.grade}', expected '{expected_grade}'.")

        expected_checksum = compute_entry_checksum(
            entry_id=entry.entry_id,
            callsign=entry.callsign,
            score=entry.score,
            mean_reaction_ms=entry.mean_reaction_ms,
            accuracy_pct=entry.accuracy_pct,
            peak_combo=entry.peak_combo,
        )
        if entry.checksum != expected_checksum:
            reasons.append("Integrity checksum mismatch (possible tampering).")

        if reasons:
            flagged.append(
                FlaggedEntry(
                    entry_id=entry.entry_id or f"row-{idx}",
                    callsign=entry.callsign or "???",
                    reasons=tuple(reasons),
                )
            )
        else:
            verified.append(entry)

    verified.sort(key=lambda item: (-item.score, item.mean_reaction_ms, item.recorded_at))
    return VerificationSummary(
        total_records=len(raw_records),
        verified_entries=tuple(verified),
        flagged_entries=tuple(flagged),
    )


def export_verified_csv(summary: VerificationSummary, output_path: Path) -> None:
    """Write verified leaderboard entries to a clean UTF-8 CSV file."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(
            [
                "rank",
                "callsign",
                "score",
                "grade",
                "mean_reaction_ms",
                "accuracy_pct",
                "discipline_pct",
                "peak_combo",
                "clutch_points",
                "recorded_at",
            ]
        )
        for rank, entry in enumerate(summary.verified_entries, start=1):
            writer.writerow(
                [
                    rank,
                    entry.callsign,
                    entry.score,
                    entry.grade,
                    f"{entry.mean_reaction_ms:.1f}",
                    f"{entry.accuracy_pct:.1f}",
                    f"{entry.discipline_pct:.1f}",
                    entry.peak_combo,
                    entry.clutch_points,
                    entry.recorded_at,
                ]
            )


def render_markdown_report(summary: VerificationSummary) -> str:
    """Format a concise, cleanly padded Markdown verification report for booth staff."""
    headers = [
        "Rank",
        "Callsign",
        "Score",
        "Grade",
        "Mean Reaction",
        "Accuracy",
        "Discipline",
        "Peak Combo",
    ]
    rows: list[list[str]] = []
    for rank, entry in enumerate(summary.verified_entries[:10], start=1):
        rows.append(
            [
                str(rank),
                f"`{entry.callsign}`",
                f"{entry.score:,}",
                f"**{entry.grade}**",
                f"{entry.mean_reaction_ms:.0f} ms",
                f"{entry.accuracy_pct:.1f}%",
                f"{entry.discipline_pct:.1f}%",
                f"{entry.peak_combo}x",
            ]
        )

    widths = [
        max(len(headers[col]), max((len(row[col]) for row in rows), default=3))
        for col in range(len(headers))
    ]
    header_line = "| " + " | ".join(headers[c].ljust(widths[c]) for c in range(len(headers))) + " |"
    sep_line = "| " + " | ".join("-" * widths[c] for c in range(len(headers))) + " |"

    lines = [
        "# SKYLINE9 Offline Booth Leaderboard Verification Report",
        "",
        f"- Total exported records: **{summary.total_records}**",
        f"- Verified authentic runs: **{len(summary.verified_entries)}**",
        f"- Flagged / rejected runs: **{len(summary.flagged_entries)}**",
        "",
        "## Verified Top Standings",
        "",
        header_line,
        sep_line,
    ]
    for row in rows:
        lines.append("| " + " | ".join(row[c].ljust(widths[c]) for c in range(len(headers))) + " |")
    if summary.flagged_entries:
        lines.extend(["", "## Flagged Records", ""])
        for bad in summary.flagged_entries:
            joined = "; ".join(bad.reasons)
            lines.append(f"- `{bad.entry_id}` (`{bad.callsign}`): {joined}")
    return "\n".join(lines) + "\n"


def build_sample_records(profile: BalanceProfile | None = None) -> list[dict[str, Any]]:
    """Build deterministic sample kiosk records calibrated to the active balance profile."""
    active_profile = profile if profile is not None else default_balance_profile()
    seeds = [
        ("booth-001", "C9X", 43850, 198.0, 95.8, 100.0, 34, 12400, "2026-12-15T10:12:00Z"),
        ("booth-002", "SKY", 31200, 232.0, 91.2, 95.0, 26, 8300, "2026-12-15T10:15:30Z"),
        ("booth-003", "JB9", 21450, 268.0, 86.4, 90.0, 21, 5800, "2026-12-15T10:18:10Z"),
        ("booth-004", "NOA", 13600, 318.0, 80.5, 85.0, 15, 3400, "2026-12-15T10:21:45Z"),
    ]
    records: list[dict[str, Any]] = []
    for item_id, tag, sc, rx, acc, disc, combo, clutch, ts in seeds:
        grade = grade_for_score(active_profile, sc).grade
        records.append(
            {
                "id": item_id,
                "callsign": tag,
                "score": sc,
                "grade": grade,
                "meanReactionMs": rx,
                "accuracyPct": acc,
                "disciplinePct": disc,
                "peakCombo": combo,
                "clutchPoints": clutch,
                "recordedAt": ts,
                "checksum": compute_entry_checksum(item_id, tag, sc, rx, acc, combo),
            }
        )
    return records


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entry point for verifying an offline booth leaderboard export."""
    parser = argparse.ArgumentParser(description="Verify SKYLINE9 booth leaderboard JSON exports.")
    parser.add_argument("--input", type=Path, default=None, help="Path to exported JSON array.")
    parser.add_argument("--balance", type=Path, default=None, help="Path to balanceConfig.json.")
    parser.add_argument("--sample", action="store_true", help="Run against built-in sample data.")
    parser.add_argument("--out-csv", type=Path, default=None)
    parser.add_argument("--out-md", type=Path, default=None)
    args = parser.parse_args(argv)

    default_cfg = Path("web/src/config/balanceConfig.json")
    if args.balance is not None:
        profile = load_balance_json(args.balance)
    elif default_cfg.exists():
        profile = load_balance_json(default_cfg)
    else:
        profile = default_balance_profile()
    if args.input is not None:
        raw = json.loads(args.input.read_text(encoding="utf-8"))
        records = raw["entries"] if isinstance(raw, dict) and "entries" in raw else raw
    elif args.sample:
        records = build_sample_records(profile)
    else:
        parser.error("Provide --input <path.json> or --sample.")

    summary = verify_leaderboard(records, profile)
    if args.out_csv is not None:
        export_verified_csv(summary, args.out_csv)
    if args.out_md is not None:
        args.out_md.parent.mkdir(parents=True, exist_ok=True)
        args.out_md.write_text(render_markdown_report(summary), encoding="utf-8")

    print(
        f"Verified {len(summary.verified_entries)}/{summary.total_records} records "
        f"({len(summary.flagged_entries)} flagged)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
