"""Comprehensive pytest-compatible test suite for SKYLINE9 companion tools."""

from __future__ import annotations

from dataclasses import replace
import json
from pathlib import Path
import tempfile
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from tools.balance_config import (
    BalanceProfile,
    GradeThreshold,
    PercentileAnchor,
    PhaseSpec,
    default_balance_profile,
    estimate_top_percentile,
    export_balance_json,
    grade_for_score,
    load_balance_json,
    validate_profile,
)
from tools.booth_server import create_booth_server
from tools.leaderboard_verifier import (
    build_sample_records,
    compute_entry_checksum,
    export_verified_csv,
    render_markdown_report,
    verify_leaderboard,
)
from tools.monte_carlo_balancer import (
    DEFAULT_ARCHETYPES,
    calibrate_balance_profile,
    main as balancer_main,
)


class BalanceConfigTests(unittest.TestCase):
    """Verify structural invariants and serialization of BalanceProfile."""

    def test_default_profile_is_valid(self) -> None:
        profile = default_balance_profile()
        self.assertEqual(validate_profile(profile), [])
        self.assertEqual(profile.run_duration_sec, 60.0)
        self.assertEqual(len(profile.phases), 4)

    def test_detects_phase_gap(self) -> None:
        profile = default_balance_profile()
        broken_phase = replace(profile.phases[1], start_sec=16.0)
        bad = replace(
            profile,
            phases=(profile.phases[0], broken_phase, profile.phases[2], profile.phases[3]),
        )
        errors = validate_profile(bad)
        self.assertTrue(any("starts at 16.0" in msg for msg in errors))

    def test_detects_excessive_special_spawn_probabilities(self) -> None:
        profile = default_balance_profile()
        bad_phase = replace(
            profile.phases[2],
            decoy_chance=0.5,
            track_chance=0.4,
            overclock_chance=0.2,
        )
        bad = replace(
            profile,
            phases=(profile.phases[0], profile.phases[1], bad_phase, profile.phases[3]),
        )
        errors = validate_profile(bad)
        self.assertTrue(any("probability sum" in msg for msg in errors))

    def test_detects_non_descending_grades(self) -> None:
        profile = default_balance_profile()
        bad_grades = (
            GradeThreshold("S+", 20000, "PRO", "#FFB020"),
            GradeThreshold("S", 22000, "ELITE", "#00AEEF"),
            GradeThreshold("C", 0, "BASE", "#94A3B8"),
        )
        errors = validate_profile(replace(profile, grades=bad_grades))
        self.assertTrue(any("strictly descend" in msg for msg in errors))

    def test_detects_broken_percentile_curve(self) -> None:
        profile = default_balance_profile()
        bad_curve = (
            PercentileAnchor(0, 99.0),
            PercentileAnchor(10000, 40.0),
            PercentileAnchor(9000, 10.0),
        )
        errors = validate_profile(replace(profile, percentile_curve=bad_curve))
        self.assertTrue(any("strictly increase" in msg for msg in errors))

    def test_grade_and_percentile_monotonicity(self) -> None:
        profile = default_balance_profile()
        self.assertEqual(grade_for_score(profile, 42000).grade, "S+")
        self.assertEqual(grade_for_score(profile, 0).grade, "C")
        low_pct = estimate_top_percentile(profile, 5000)
        mid_pct = estimate_top_percentile(profile, 18000)
        high_pct = estimate_top_percentile(profile, 42000)
        self.assertGreater(low_pct, mid_pct)
        self.assertGreater(mid_pct, high_pct)

    def test_export_and_load_roundtrip(self) -> None:
        profile = default_balance_profile()
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "balanceConfig.json"
            export_balance_json(profile, target)
            loaded = load_balance_json(target)
            self.assertEqual(loaded, profile)

    def test_invalid_export_raises(self) -> None:
        bad = replace(default_balance_profile(), run_duration_sec=0.0)
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(ValueError):
                export_balance_json(bad, Path(tmp) / "bad.json")


class MonteCarloBalancerTests(unittest.TestCase):
    """Verify Monte-Carlo difficulty simulation determinism and tier separation."""

    def test_calibration_is_deterministic_and_separates_tiers(self) -> None:
        profile_a, report_a = calibrate_balance_profile(runs_per_tier=250, seed=4242)
        profile_b, report_b = calibrate_balance_profile(runs_per_tier=250, seed=4242)

        self.assertEqual(profile_a, profile_b)
        self.assertEqual(report_a, report_b)
        self.assertEqual(validate_profile(profile_a), [])
        self.assertTrue(report_a.tier_separation_ok)
        self.assertEqual(report_a.total_runs, 250 * len(DEFAULT_ARCHETYPES))

        # S+ should feel genuinely prestigious without being unreachable
        self.assertGreaterEqual(report_a.s_plus_share_pct, 1.0)
        self.assertLessEqual(report_a.s_plus_share_pct, 8.0)

        # Casual median should still feel rewarding while Pro dominates S+
        casual = report_a.tiers[0]
        pro = report_a.tiers[-1]
        self.assertGreater(casual.p50_score, 3000)
        self.assertGreater(pro.p50_score, casual.p50_score * 2)

    def test_cli_exports_config_and_report(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cfg_path = Path(tmp) / "balanceConfig.json"
            rep_path = Path(tmp) / "report.json"
            exit_code = balancer_main(
                [
                    "--runs-per-tier",
                    "120",
                    "--seed",
                    "777",
                    "--export",
                    str(cfg_path),
                    "--report",
                    str(rep_path),
                ]
            )
            self.assertEqual(exit_code, 0)
            self.assertTrue(cfg_path.exists())
            self.assertTrue(rep_path.exists())
            loaded: BalanceProfile = load_balance_json(cfg_path)
            self.assertTrue(loaded.calibration_meta.get("calibrated"))


class LeaderboardVerifierTests(unittest.TestCase):
    """Verify checksum integrity, tamper detection, and booth report exports."""

    def test_valid_sample_records_pass(self) -> None:
        profile = default_balance_profile()
        records = build_sample_records(profile)
        summary = verify_leaderboard(records, profile)
        self.assertEqual(len(summary.verified_entries), len(records))
        self.assertEqual(len(summary.flagged_entries), 0)
        scores = [item.score for item in summary.verified_entries]
        self.assertEqual(scores, sorted(scores, reverse=True))

    def test_detects_tampered_score_checksum_mismatch(self) -> None:
        profile = default_balance_profile()
        records = build_sample_records(profile)
        records[0]["score"] = records[0]["score"] + 1000
        summary = verify_leaderboard(records, profile)
        self.assertEqual(len(summary.flagged_entries), 1)
        self.assertTrue(
            any("checksum mismatch" in r for r in summary.flagged_entries[0].reasons)
        )

    def test_detects_inhuman_reaction_and_invalid_callsign(self) -> None:
        profile = default_balance_profile()
        entry_id = "bot-999"
        tag = "BOT!"
        score = 31000
        rx = 42.0
        acc = 99.0
        combo = 45
        bad_record = {
            "id": entry_id,
            "callsign": tag,
            "score": score,
            "grade": grade_for_score(profile, score).grade,
            "meanReactionMs": rx,
            "accuracyPct": acc,
            "disciplinePct": 100.0,
            "peakCombo": combo,
            "clutchPoints": 9000,
            "recordedAt": "2026-12-15T11:00:00Z",
            "checksum": compute_entry_checksum(entry_id, tag, score, rx, acc, combo),
        }
        summary = verify_leaderboard([bad_record], profile)
        self.assertEqual(len(summary.verified_entries), 0)
        self.assertEqual(len(summary.flagged_entries), 1)
        reasons = " ".join(summary.flagged_entries[0].reasons)
        self.assertIn("Invalid 3-char callsign", reasons)
        self.assertIn("outside human bounds", reasons)

    def test_detects_duplicate_entry_id(self) -> None:
        profile = default_balance_profile()
        records = build_sample_records(profile)
        duplicated = [records[0], dict(records[0])]
        summary = verify_leaderboard(duplicated, profile)
        self.assertEqual(len(summary.verified_entries), 1)
        self.assertEqual(len(summary.flagged_entries), 1)

    def test_csv_and_markdown_export(self) -> None:
        profile = default_balance_profile()
        summary = verify_leaderboard(build_sample_records(profile), profile)
        with tempfile.TemporaryDirectory() as tmp:
            csv_path = Path(tmp) / "verified.csv"
            export_verified_csv(summary, csv_path)
            lines = csv_path.read_text(encoding="utf-8").strip().splitlines()
            self.assertEqual(len(lines), 1 + len(summary.verified_entries))
            self.assertTrue(lines[0].startswith("rank,callsign,score"))

            md_text = render_markdown_report(summary)
            self.assertIn("SKYLINE9 Offline Booth Leaderboard Verification Report", md_text)
            self.assertIn("`C9X`", md_text)


class BoothServerTests(unittest.TestCase):
    """Integration test for the zero-dependency offline booth HTTP server."""

    def test_health_balance_and_verify_endpoints(self) -> None:
        profile = default_balance_profile()
        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = Path(tmp) / "dist"
            dist_dir.mkdir()
            (dist_dir / "index.html").write_text("<html><body>SKYLINE9</body></html>", "utf-8")
            bal_path = Path(tmp) / "balanceConfig.json"
            export_balance_json(profile, bal_path)

            server = create_booth_server(dist_dir, "127.0.0.1", 0, bal_path)
            port = server.server_address[1]
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                with urlopen(f"http://127.0.0.1:{port}/api/health", timeout=5) as resp:
                    health = json.loads(resp.read().decode("utf-8"))
                    self.assertEqual(health["status"], "ok")
                    self.assertTrue(health["offlineReady"])

                with urlopen(f"http://127.0.0.1:{port}/api/balance", timeout=5) as resp:
                    bal = json.loads(resp.read().decode("utf-8"))
                    self.assertEqual(bal["game_title"], "SKYLINE9")

                sample_payload = json.dumps({"entries": build_sample_records(profile)}).encode(
                    "utf-8"
                )
                req = Request(
                    f"http://127.0.0.1:{port}/api/verify-export",
                    data=sample_payload,
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urlopen(req, timeout=5) as resp:
                    result = json.loads(resp.read().decode("utf-8"))
                    self.assertEqual(result["verifiedCount"], 4)
                    self.assertEqual(result["flaggedCount"], 0)

                with self.assertRaises(HTTPError) as ctx:
                    req_bad = Request(
                        f"http://127.0.0.1:{port}/api/unknown",
                        data=b"{}",
                        method="POST",
                    )
                    urlopen(req_bad, timeout=5)
                self.assertEqual(ctx.exception.code, 404)
            finally:
                server.shutdown()
                server.server_close()
                thread.join(timeout=3)


class PhaseSpecEdgeTests(unittest.TestCase):
    """Guardrail checks on PhaseSpec field constraints."""

    def test_rejects_short_lifetime_phase(self) -> None:
        base = default_balance_profile()
        too_fast = PhaseSpec(
            phase_id="broken",
            name="TOO FAST",
            tagline="Impossible",
            start_sec=0.0,
            end_sec=60.0,
            spawn_interval_ms=400,
            target_lifetime_ms=250,
            target_radius_px=30,
            max_concurrent=3,
            decoy_chance=0.0,
            track_chance=0.0,
            overclock_chance=0.0,
            combo_cap=2.0,
        )
        errors = validate_profile(replace(base, phases=(too_fast,)))
        self.assertTrue(any("target_lifetime_ms" in msg for msg in errors))


if __name__ == "__main__":
    unittest.main()
