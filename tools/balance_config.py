"""Single-source-of-truth balance configuration for SKYLINE9: Cloud9 Reflex Arena.

All timing, spawn curves, scoring multipliers, grade thresholds, and calibrated
percentile anchors live here and export cleanly to the TypeScript web client.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
import json
from pathlib import Path
from typing import Any


@dataclass(frozen=True)
class PhaseSpec:
    """Gameplay parameters for one time slice of the 60-second arcade run."""

    phase_id: str
    name: str
    tagline: str
    start_sec: float
    end_sec: float
    spawn_interval_ms: int
    target_lifetime_ms: int
    target_radius_px: int
    max_concurrent: int
    decoy_chance: float
    track_chance: float
    overclock_chance: float
    combo_cap: float


@dataclass(frozen=True)
class ScoringSpec:
    """Deterministic scoring rules shared by the simulator and Canvas runtime."""

    base_flick_points: int
    perfect_bonus: int
    great_bonus: int
    bullseye_bonus: int
    decoy_dodge_bonus: int
    decoy_penalty: int
    track_tick_points: int
    track_complete_bonus: int
    overclock_multiplier: float
    surge_multiplier: float
    perfect_reaction_ms: int
    great_reaction_ms: int
    bullseye_ratio: float


@dataclass(frozen=True)
class GradeThreshold:
    """Score cutline for a reflex scorecard grade."""

    grade: str
    min_score: int
    label: str
    accent_hex: str


@dataclass(frozen=True)
class PercentileAnchor:
    """Score-to-top-percentile mapping calibrated via Monte-Carlo simulation."""

    score: int
    top_percent: float


@dataclass(frozen=True)
class BalanceProfile:
    """Complete serializable balance specification consumed by the web arena."""

    schema_version: str
    game_title: str
    run_duration_sec: float
    surge_charge_per_hit: float
    surge_duration_sec: float
    phases: tuple[PhaseSpec, ...]
    scoring: ScoringSpec
    grades: tuple[GradeThreshold, ...]
    percentile_curve: tuple[PercentileAnchor, ...]
    calibration_meta: dict[str, Any]


def default_balance_profile() -> BalanceProfile:
    """Return the baseline 4-phase 60-second booth balance specification."""
    phases = (
        PhaseSpec(
            phase_id="warmup",
            name="WARMUP LOCK",
            tagline="Acquire sky nodes. Build instant rhythm.",
            start_sec=0.0,
            end_sec=15.0,
            spawn_interval_ms=860,
            target_lifetime_ms=1650,
            target_radius_px=40,
            max_concurrent=3,
            decoy_chance=0.0,
            track_chance=0.0,
            overclock_chance=0.0,
            combo_cap=2.0,
        ),
        PhaseSpec(
            phase_id="discipline",
            name="SIGNAL DISCIPLINE",
            tagline="Flick cyan. Hold fire on crimson breaches.",
            start_sec=15.0,
            end_sec=35.0,
            spawn_interval_ms=670,
            target_lifetime_ms=1380,
            target_radius_px=34,
            max_concurrent=4,
            decoy_chance=0.22,
            track_chance=0.08,
            overclock_chance=0.0,
            combo_cap=3.0,
        ),
        PhaseSpec(
            phase_id="track",
            name="TRACK & FLICK",
            tagline="Lock onto moving orbs while clearing flank nodes.",
            start_sec=35.0,
            end_sec=50.0,
            spawn_interval_ms=600,
            target_lifetime_ms=1280,
            target_radius_px=31,
            max_concurrent=4,
            decoy_chance=0.16,
            track_chance=0.28,
            overclock_chance=0.06,
            combo_cap=3.5,
        ),
        PhaseSpec(
            phase_id="clutch",
            name="OVERTIME CLUTCH",
            tagline="Final 10 seconds. Chain amber cores for 4x.",
            start_sec=50.0,
            end_sec=60.0,
            spawn_interval_ms=440,
            target_lifetime_ms=1120,
            target_radius_px=30,
            max_concurrent=5,
            decoy_chance=0.10,
            track_chance=0.12,
            overclock_chance=0.45,
            combo_cap=4.0,
        ),
    )

    scoring = ScoringSpec(
        base_flick_points=60,
        perfect_bonus=40,
        great_bonus=20,
        bullseye_bonus=25,
        decoy_dodge_bonus=75,
        decoy_penalty=180,
        track_tick_points=20,
        track_complete_bonus=180,
        overclock_multiplier=1.5,
        surge_multiplier=1.4,
        perfect_reaction_ms=260,
        great_reaction_ms=420,
        bullseye_ratio=0.38,
    )

    grades = (
        GradeThreshold("S+", 38000, "PRO STAGE READY", "#FFB020"),
        GradeThreshold("S", 26000, "ELITE REFLEX", "#00AEEF"),
        GradeThreshold("A", 16500, "COMPETITIVE LOCK", "#22E58A"),
        GradeThreshold("B", 10000, "ARENA CHALLENGER", "#7DD3FC"),
        GradeThreshold("C", 0, "WARMUP COMPLETE", "#94A3B8"),
    )

    percentile_curve = (
        PercentileAnchor(0, 99.0),
        PercentileAnchor(8000, 82.0),
        PercentileAnchor(14000, 58.0),
        PercentileAnchor(20500, 34.0),
        PercentileAnchor(28000, 15.0),
        PercentileAnchor(38000, 3.5),
        PercentileAnchor(48000, 0.8),
    )

    return BalanceProfile(
        schema_version="1.0.0",
        game_title="SKYLINE9",
        run_duration_sec=60.0,
        surge_charge_per_hit=8.5,
        surge_duration_sec=3.5,
        phases=phases,
        scoring=scoring,
        grades=grades,
        percentile_curve=percentile_curve,
        calibration_meta={
            "calibrated": False,
            "seed": 20260909,
            "total_simulated_runs": 0,
        },
    )


def validate_profile(profile: BalanceProfile) -> list[str]:
    """Validate structural and mathematical invariants of a balance profile."""
    errors: list[str] = []

    if profile.run_duration_sec <= 0.0 or profile.run_duration_sec > 180.0:
        errors.append("run_duration_sec must be in (0, 180].")

    if not profile.phases:
        errors.append("At least one phase is required.")
        return errors

    expected_start = 0.0
    for phase in profile.phases:
        if abs(phase.start_sec - expected_start) > 1e-6:
            errors.append(
                f"Phase '{phase.phase_id}' starts at {phase.start_sec}, expected {expected_start}."
            )
        if phase.end_sec <= phase.start_sec:
            errors.append(f"Phase '{phase.phase_id}' end_sec must exceed start_sec.")
        if phase.spawn_interval_ms < 150:
            errors.append(f"Phase '{phase.phase_id}' spawn_interval_ms too aggressive (<150ms).")
        if phase.target_lifetime_ms < 500:
            errors.append(f"Phase '{phase.phase_id}' target_lifetime_ms too short (<500ms).")
        if phase.target_radius_px < 16 or phase.target_radius_px > 80:
            errors.append(f"Phase '{phase.phase_id}' target_radius_px out of playable bounds.")
        if phase.max_concurrent < 1 or phase.max_concurrent > 8:
            errors.append(f"Phase '{phase.phase_id}' max_concurrent must be between 1 and 8.")
        special_sum = phase.decoy_chance + phase.track_chance + phase.overclock_chance
        if special_sum < 0.0 or special_sum > 0.95:
            errors.append(
                f"Phase '{phase.phase_id}' special spawn probability sum ({special_sum:.2f}) "
                "must stay in [0.0, 0.95]."
            )
        if phase.combo_cap < 1.0 or phase.combo_cap > 6.0:
            errors.append(f"Phase '{phase.phase_id}' combo_cap must be in [1.0, 6.0].")
        expected_start = phase.end_sec

    if abs(expected_start - profile.run_duration_sec) > 1e-6:
        errors.append(
            f"Phases end at {expected_start}s but run_duration_sec is {profile.run_duration_sec}s."
        )

    prev_min = 10**9
    for threshold in profile.grades:
        if threshold.min_score >= prev_min:
            errors.append(
                f"Grade '{threshold.grade}' min_score ({threshold.min_score}) "
                "must strictly descend."
            )
        prev_min = threshold.min_score

    if not profile.grades or profile.grades[-1].min_score != 0:
        errors.append("Lowest grade must have min_score == 0.")

    prev_score = -1
    prev_pct = 101.0
    for anchor in profile.percentile_curve:
        if anchor.score <= prev_score:
            errors.append("percentile_curve scores must strictly increase.")
        if anchor.top_percent > prev_pct or anchor.top_percent < 0.1:
            errors.append("percentile_curve top_percent must monotonically descend (>= 0.1).")
        prev_score = anchor.score
        prev_pct = anchor.top_percent

    return errors


def grade_for_score(profile: BalanceProfile, score: int) -> GradeThreshold:
    """Resolve the GradeThreshold achieved for a given integer score."""
    for threshold in profile.grades:
        if score >= threshold.min_score:
            return threshold
    return profile.grades[-1]


def estimate_top_percentile(profile: BalanceProfile, score: int) -> float:
    """Linearly interpolate a player's top-X% standing from the calibrated curve."""
    anchors = profile.percentile_curve
    if not anchors:
        return 50.0
    if score <= anchors[0].score:
        return anchors[0].top_percent
    if score >= anchors[-1].score:
        return anchors[-1].top_percent

    for idx in range(len(anchors) - 1):
        low = anchors[idx]
        high = anchors[idx + 1]
        if low.score <= score <= high.score:
            span = max(1, high.score - low.score)
            ratio = (score - low.score) / span
            pct = low.top_percent + ratio * (high.top_percent - low.top_percent)
            return round(pct, 1)
    return anchors[-1].top_percent


def profile_to_dict(profile: BalanceProfile) -> dict[str, Any]:
    """Convert BalanceProfile into a JSON-ready dictionary."""
    raw = asdict(profile)
    raw["phases"] = list(raw["phases"])
    raw["grades"] = list(raw["grades"])
    raw["percentile_curve"] = list(raw["percentile_curve"])
    return raw


def profile_from_dict(data: dict[str, Any]) -> BalanceProfile:
    """Deserialize a BalanceProfile from a parsed JSON dictionary."""
    phases = tuple(PhaseSpec(**item) for item in data["phases"])
    scoring = ScoringSpec(**data["scoring"])
    grades = tuple(GradeThreshold(**item) for item in data["grades"])
    percentile_curve = tuple(PercentileAnchor(**item) for item in data["percentile_curve"])
    return BalanceProfile(
        schema_version=str(data["schema_version"]),
        game_title=str(data["game_title"]),
        run_duration_sec=float(data["run_duration_sec"]),
        surge_charge_per_hit=float(data["surge_charge_per_hit"]),
        surge_duration_sec=float(data["surge_duration_sec"]),
        phases=phases,
        scoring=scoring,
        grades=grades,
        percentile_curve=percentile_curve,
        calibration_meta=dict(data.get("calibration_meta", {})),
    )


def export_balance_json(profile: BalanceProfile, output_path: Path) -> None:
    """Validate and write the balance configuration JSON to disk."""
    errors = validate_profile(profile)
    if errors:
        raise ValueError("Invalid balance profile: " + "; ".join(errors))
    output_path.parent.mkdir(parents=True, exist_ok=True)
    payload = profile_to_dict(profile)
    output_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")


def load_balance_json(input_path: Path) -> BalanceProfile:
    """Read, deserialize, and validate a balance configuration JSON file."""
    data = json.loads(input_path.read_text(encoding="utf-8"))
    profile = profile_from_dict(data)
    errors = validate_profile(profile)
    if errors:
        raise ValueError("Invalid balance profile: " + "; ".join(errors))
    return profile
