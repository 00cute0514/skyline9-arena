"""Monte-Carlo difficulty balancer and score-distribution validator for SKYLINE9.

Simulates thousands of 60-second booth runs across five realistic player skill
archetypes to calibrate grade thresholds, percentile curves, and pacing fairness.
"""

from __future__ import annotations

import argparse
from dataclasses import asdict, dataclass, replace
import json
import math
from pathlib import Path
import random
from statistics import mean
from typing import Sequence

from tools.balance_config import (
    BalanceProfile,
    GradeThreshold,
    PercentileAnchor,
    PhaseSpec,
    default_balance_profile,
    export_balance_json,
    grade_for_score,
)


@dataclass(frozen=True)
class SkillArchetype:
    """Behavioral model for one booth visitor skill bracket."""

    tier_id: str
    display_name: str
    booth_population_weight: float
    mean_reaction_ms: float
    reaction_std_ms: float
    hit_accuracy: float
    bullseye_rate: float
    decoy_dodge_rate: float
    track_hold_ratio: float


@dataclass(frozen=True)
class SimulatedRunResult:
    """Summary metrics produced by a single simulated 60-second run."""

    score: int
    mean_reaction_ms: float
    accuracy_pct: float
    discipline_pct: float
    peak_combo: int
    clutch_points: int


@dataclass(frozen=True)
class TierSummary:
    """Aggregated score distribution for one skill archetype."""

    tier_id: str
    display_name: str
    runs: int
    mean_score: float
    p10_score: int
    p50_score: int
    p90_score: int
    mean_reaction_ms: float
    mean_accuracy_pct: float
    grade_distribution: dict[str, float]


@dataclass(frozen=True)
class CalibrationReport:
    """Full calibration report written for verification and JetBrains showcase."""

    seed: int
    runs_per_tier: int
    total_runs: int
    tier_separation_ok: bool
    s_plus_share_pct: float
    tiers: tuple[TierSummary, ...]
    calibrated_grades: tuple[GradeThreshold, ...]
    calibrated_percentiles: tuple[PercentileAnchor, ...]


DEFAULT_ARCHETYPES: tuple[SkillArchetype, ...] = (
    SkillArchetype(
        tier_id="casual_visitor",
        display_name="Casual Expo Visitor",
        booth_population_weight=0.30,
        mean_reaction_ms=435.0,
        reaction_std_ms=75.0,
        hit_accuracy=0.68,
        bullseye_rate=0.22,
        decoy_dodge_rate=0.76,
        track_hold_ratio=0.52,
    ),
    SkillArchetype(
        tier_id="weekend_gamer",
        display_name="Weekend FPS Player",
        booth_population_weight=0.35,
        mean_reaction_ms=340.0,
        reaction_std_ms=55.0,
        hit_accuracy=0.79,
        bullseye_rate=0.35,
        decoy_dodge_rate=0.86,
        track_hold_ratio=0.68,
    ),
    SkillArchetype(
        tier_id="competitive_ranked",
        display_name="Competitive Ranked",
        booth_population_weight=0.22,
        mean_reaction_ms=272.0,
        reaction_std_ms=42.0,
        hit_accuracy=0.88,
        bullseye_rate=0.49,
        decoy_dodge_rate=0.93,
        track_hold_ratio=0.81,
    ),
    SkillArchetype(
        tier_id="semi_pro",
        display_name="Collegiate / Semi-Pro",
        booth_population_weight=0.10,
        mean_reaction_ms=224.0,
        reaction_std_ms=32.0,
        hit_accuracy=0.94,
        bullseye_rate=0.64,
        decoy_dodge_rate=0.97,
        track_hold_ratio=0.90,
    ),
    SkillArchetype(
        tier_id="pro_aim",
        display_name="Cloud9 Pro Stage Aim",
        booth_population_weight=0.03,
        mean_reaction_ms=188.0,
        reaction_std_ms=24.0,
        hit_accuracy=0.975,
        bullseye_rate=0.78,
        decoy_dodge_rate=0.99,
        track_hold_ratio=0.96,
    ),
)


def _percentile(sorted_values: Sequence[int], pct: float) -> int:
    """Compute an integer percentile from an already-sorted sequence."""
    if not sorted_values:
        return 0
    clamped = max(0.0, min(100.0, pct))
    pos = (clamped / 100.0) * (len(sorted_values) - 1)
    low_idx = int(math.floor(pos))
    high_idx = min(len(sorted_values) - 1, low_idx + 1)
    frac = pos - low_idx
    val = sorted_values[low_idx] + frac * (sorted_values[high_idx] - sorted_values[low_idx])
    return int(round(val))


def _phase_at_time(profile: BalanceProfile, elapsed_sec: float) -> PhaseSpec:
    """Return the active PhaseSpec for the elapsed timestamp in seconds."""
    for phase in profile.phases:
        if phase.start_sec <= elapsed_sec < phase.end_sec:
            return phase
    return profile.phases[-1]


def simulate_single_run(
    profile: BalanceProfile,
    archetype: SkillArchetype,
    rng: random.Random,
) -> SimulatedRunResult:
    """Simulate a full 60-second run using exact scoring math matching the web client."""
    scoring = profile.scoring
    elapsed_ms = 250.0
    end_ms = profile.run_duration_sec * 1000.0

    score = 0
    clutch_points = 0
    combo = 0
    peak_combo = 0
    surge_charge = 0.0
    surge_until_ms = -1.0

    shots_attempted = 0
    shots_hit = 0
    decoys_seen = 0
    decoys_dodged = 0
    reactions: list[float] = []

    while elapsed_ms < end_ms:
        elapsed_sec = elapsed_ms / 1000.0
        phase = _phase_at_time(profile, elapsed_sec)
        surge_active = elapsed_ms < surge_until_ms
        surge_mult = scoring.surge_multiplier if surge_active else 1.0

        roll = rng.random()
        if roll < phase.decoy_chance:
            decoys_seen += 1
            if rng.random() <= archetype.decoy_dodge_rate:
                decoys_dodged += 1
                gained = int(round(scoring.decoy_dodge_bonus * surge_mult))
                score += gained
                if phase.phase_id == "clutch":
                    clutch_points += gained
            else:
                shots_attempted += 1
                combo = 0
                score = max(0, score - scoring.decoy_penalty)
        elif roll < phase.decoy_chance + phase.track_chance:
            # Tracking orb stays active for ~1.8s (~10 scoring ticks)
            ticks_total = 10
            held_ticks = 0
            for _ in range(ticks_total):
                if rng.random() <= archetype.track_hold_ratio:
                    held_ticks += 1
            if held_ticks >= 3:
                combo += 1
                peak_combo = max(peak_combo, combo)
                combo_mult = min(phase.combo_cap, 1.0 + combo * 0.1)
                tick_pts = held_ticks * scoring.track_tick_points
                complete_pts = scoring.track_complete_bonus if held_ticks >= 7 else 0
                gained = int(round((tick_pts + complete_pts) * combo_mult * surge_mult))
                score += gained
                if phase.phase_id == "clutch":
                    clutch_points += gained
                surge_charge += profile.surge_charge_per_hit * 1.4
            else:
                combo = 0
        else:
            is_overclock = roll < (
                phase.decoy_chance + phase.track_chance + phase.overclock_chance
            )
            shots_attempted += 1
            reaction_ms = max(
                115.0,
                rng.gauss(archetype.mean_reaction_ms, archetype.reaction_std_ms),
            )
            hit_success = (
                reaction_ms < phase.target_lifetime_ms
                and rng.random() <= archetype.hit_accuracy
            )
            if hit_success:
                shots_hit += 1
                reactions.append(reaction_ms)
                combo += 1
                peak_combo = max(peak_combo, combo)
                combo_mult = min(phase.combo_cap, 1.0 + combo * 0.1)

                base_pts = scoring.base_flick_points
                if reaction_ms <= scoring.perfect_reaction_ms:
                    base_pts += scoring.perfect_bonus
                elif reaction_ms <= scoring.great_reaction_ms:
                    base_pts += scoring.great_bonus
                if rng.random() <= archetype.bullseye_rate:
                    base_pts += scoring.bullseye_bonus

                oc_mult = scoring.overclock_multiplier if is_overclock else 1.0
                gained = int(round(base_pts * combo_mult * oc_mult * surge_mult))
                score += gained
                if phase.phase_id == "clutch":
                    clutch_points += gained
                surge_charge += profile.surge_charge_per_hit
            else:
                combo = 0

        if surge_charge >= 100.0 and elapsed_ms >= surge_until_ms:
            surge_charge = 0.0
            surge_until_ms = elapsed_ms + profile.surge_duration_sec * 1000.0

        jitter = rng.uniform(0.92, 1.08)
        elapsed_ms += phase.spawn_interval_ms * jitter

    mean_rx = mean(reactions) if reactions else archetype.mean_reaction_ms
    acc_pct = (shots_hit / shots_attempted * 100.0) if shots_attempted > 0 else 0.0
    disc_pct = (decoys_dodged / decoys_seen * 100.0) if decoys_seen > 0 else 100.0

    return SimulatedRunResult(
        score=score,
        mean_reaction_ms=round(mean_rx, 1),
        accuracy_pct=round(acc_pct, 1),
        discipline_pct=round(disc_pct, 1),
        peak_combo=peak_combo,
        clutch_points=clutch_points,
    )


def _round_cutline(raw_score: int) -> int:
    """Round a grade threshold to the nearest clean 500-point arcade milestone."""
    return max(500, int(round(raw_score / 500.0)) * 500)


def calibrate_balance_profile(
    base_profile: BalanceProfile | None = None,
    archetypes: Sequence[SkillArchetype] = DEFAULT_ARCHETYPES,
    runs_per_tier: int = 1000,
    seed: int = 20260909,
) -> tuple[BalanceProfile, CalibrationReport]:
    """Run Monte-Carlo calibration and return updated BalanceProfile plus report."""
    profile = base_profile if base_profile is not None else default_balance_profile()
    rng = random.Random(seed)

    tier_runs: dict[str, list[SimulatedRunResult]] = {}
    weighted_scores: list[int] = []

    for arch in archetypes:
        results = [simulate_single_run(profile, arch, rng) for _ in range(runs_per_tier)]
        tier_runs[arch.tier_id] = results

        sample_count = max(1, int(round(arch.booth_population_weight * runs_per_tier * 2)))
        for _ in range(sample_count):
            weighted_scores.append(rng.choice(results).score)

    weighted_scores.sort()

    # Calibrate arcade grade cutlines from weighted booth population percentiles:
    # S+ = top ~3.5% (p96.5), S = top ~14% (p86), A = top ~38% (p62), B = top ~72% (p28)
    s_plus_min = _round_cutline(_percentile(weighted_scores, 96.5))
    s_min = min(s_plus_min - 1500, _round_cutline(_percentile(weighted_scores, 86.0)))
    a_min = min(s_min - 1500, _round_cutline(_percentile(weighted_scores, 62.0)))
    b_min = min(a_min - 1500, _round_cutline(_percentile(weighted_scores, 28.0)))

    calibrated_grades = (
        GradeThreshold("S+", s_plus_min, "PRO STAGE READY", "#FFB020"),
        GradeThreshold("S", s_min, "ELITE REFLEX", "#00AEEF"),
        GradeThreshold("A", a_min, "COMPETITIVE LOCK", "#22E58A"),
        GradeThreshold("B", b_min, "ARENA CHALLENGER", "#7DD3FC"),
        GradeThreshold("C", 0, "WARMUP COMPLETE", "#94A3B8"),
    )

    anchor_points = [
        (0.0, 99.0),
        (15.0, 85.0),
        (35.0, 65.0),
        (55.0, 45.0),
        (75.0, 25.0),
        (90.0, 10.0),
        (96.5, 3.5),
        (99.2, 0.8),
    ]
    curve_list: list[PercentileAnchor] = [PercentileAnchor(0, 99.0)]
    prev_score = 0
    for pop_pct, top_pct in anchor_points[1:]:
        candidate = _percentile(weighted_scores, pop_pct)
        strict_score = max(prev_score + 250, candidate)
        curve_list.append(PercentileAnchor(strict_score, top_pct))
        prev_score = strict_score
    calibrated_percentiles = tuple(curve_list)

    calibrated_profile = replace(
        profile,
        grades=calibrated_grades,
        percentile_curve=calibrated_percentiles,
        calibration_meta={
            "calibrated": True,
            "seed": seed,
            "runs_per_tier": runs_per_tier,
            "total_simulated_runs": runs_per_tier * len(archetypes),
        },
    )

    summaries: list[TierSummary] = []
    for arch in archetypes:
        results = tier_runs[arch.tier_id]
        sorted_scores = sorted(r.score for r in results)
        grade_counts: dict[str, int] = {g.grade: 0 for g in calibrated_grades}
        for run in results:
            grade_counts[grade_for_score(calibrated_profile, run.score).grade] += 1
        grade_dist = {
            grade: round(count / len(results) * 100.0, 1)
            for grade, count in grade_counts.items()
        }
        summaries.append(
            TierSummary(
                tier_id=arch.tier_id,
                display_name=arch.display_name,
                runs=len(results),
                mean_score=round(mean(sorted_scores), 1),
                p10_score=_percentile(sorted_scores, 10.0),
                p50_score=_percentile(sorted_scores, 50.0),
                p90_score=_percentile(sorted_scores, 90.0),
                mean_reaction_ms=round(mean(r.mean_reaction_ms for r in results), 1),
                mean_accuracy_pct=round(mean(r.accuracy_pct for r in results), 1),
                grade_distribution=grade_dist,
            )
        )

    tier_separation_ok = all(
        summaries[idx].p50_score < summaries[idx + 1].p50_score
        for idx in range(len(summaries) - 1)
    )
    s_plus_hits = sum(1 for sc in weighted_scores if sc >= s_plus_min)
    s_plus_share_pct = round(s_plus_hits / max(1, len(weighted_scores)) * 100.0, 2)

    report = CalibrationReport(
        seed=seed,
        runs_per_tier=runs_per_tier,
        total_runs=runs_per_tier * len(archetypes),
        tier_separation_ok=tier_separation_ok,
        s_plus_share_pct=s_plus_share_pct,
        tiers=tuple(summaries),
        calibrated_grades=calibrated_grades,
        calibrated_percentiles=calibrated_percentiles,
    )
    return calibrated_profile, report


def report_to_dict(report: CalibrationReport) -> dict[str, object]:
    """Serialize a CalibrationReport to JSON-compatible primitives."""
    raw = asdict(report)
    raw["tiers"] = list(raw["tiers"])
    raw["calibrated_grades"] = list(raw["calibrated_grades"])
    raw["calibrated_percentiles"] = list(raw["calibrated_percentiles"])
    return raw


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entry point for running calibration and exporting balanceConfig.json."""
    parser = argparse.ArgumentParser(
        description="SKYLINE9 Monte-Carlo difficulty balancer and percentile calibrator."
    )
    parser.add_argument("--runs-per-tier", type=int, default=2000)
    parser.add_argument("--seed", type=int, default=20260909)
    parser.add_argument("--export", type=Path, default=None)
    parser.add_argument("--report", type=Path, default=None)
    args = parser.parse_args(argv)

    profile, report = calibrate_balance_profile(
        runs_per_tier=args.runs_per_tier,
        seed=args.seed,
    )

    if args.export is not None:
        export_balance_json(profile, args.export)
        print(f"Exported calibrated balance config -> {args.export}")

    if args.report is not None:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(
            json.dumps(report_to_dict(report), indent=2) + "\n",
            encoding="utf-8",
        )
        print(f"Wrote calibration report -> {args.report}")

    print(
        f"Simulated {report.total_runs} runs (seed={report.seed}) | "
        f"Tier separation OK: {report.tier_separation_ok} | "
        f"S+ booth share: {report.s_plus_share_pct}%"
    )
    for tier in report.tiers:
        print(
            f"  - {tier.display_name:24s} | p10={tier.p10_score:6d} "
            f"p50={tier.p50_score:6d} p90={tier.p90_score:6d} | "
            f"rx={tier.mean_reaction_ms:5.1f}ms acc={tier.mean_accuracy_pct:5.1f}%"
        )
    return 0 if report.tier_separation_ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
