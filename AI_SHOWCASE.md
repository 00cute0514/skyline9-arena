# AI & JetBrains Tooling Showcase — SKYLINE9

> **Team NoA** · Cloud9 x JetBrains: Sky's The Limit Hackathon 2026 (Category 3: Event Mini Game)

## How JetBrains PyCharm Drove SKYLINE9 Engineering

Rather than hand-guessing arcade scoring weights and shipping an untested browser toy, we anchored **SKYLINE9** on a **Python 3.12 companion engineering suite** developed and inspected inside **JetBrains PyCharm Community Edition 2025.2.6.1 (`build PC-252.28539.58`)**.

### 1. Single-Source-of-Truth Balance Calibration (Monte-Carlo Loop)

A great expo mini-game must feel instantly rewarding for a first-time visitor while giving high-elo competitive gamers an authentic skill ceiling worth replaying.

- We modeled five distinct booth skill archetypes in `tools/monte_carlo_balancer.py` (Casual Expo Visitor through Cloud9 Pro Stage Aim) using the exact scoring math implemented in `web/src/engine/arenaEngine.ts`.
- **Real Calibration Catch:** On our first 10,000-run simulation pass, baseline flick scoring (`120` pts) combined with `4.0x` clutch combos and `1.6x` overclock multipliers pushed Pro p90 runs to `108,710` — overshooting our `85,000` plausibility guardrail in `tools/leaderboard_verifier.py` and inflating scores into noisy 6-digit numbers.
- Using PyCharm's Run Configuration (`Run Monte-Carlo Balancer`), we tuned `ScoringSpec` in `tools/balance_config.py` and re-ran 10,000 seeded runs (`seed=20260909`). That tightened the entire arcade scale into crisp 5-digit milestones (`Casual p50 = 8,310`, `Ranked p50 = 21,844`, `Pro p50 = 43,414`, `S+ share = 3.48%`) and exported `web/src/config/balanceConfig.json` directly into the TypeScript client.

### 2. PyCharm Headless Static Inspection (`bin/inspect.bat`)

We configured a portable `.idea/` project (`.idea/modules.xml`, `.idea/skyline9.iml`, `.idea/inspectionProfiles/Project_Default.xml`, and three `.idea/runConfigurations/*.xml` using `$PROJECT_DIR$` with zero machine-specific paths) and ran PyCharm's real headless inspection CLI against `tools/`.

**4 real findings caught by PyCharm on Pass 1 and fixed at the root:**

1. `tools/booth_server.py:70` (`PyPep8NamingInspection`): `do_POST` protocol handler flagged against lowercase naming rules -> documented with `# noinspection PyPep8Naming`.
2. `tools/booth_server.py:112` (`PyShadowingBuiltinsInspection`): `format` parameter in `log_message` shadowed built-in `format()` -> renamed to `msg_format`.
3. `tools/tests/test_suite.py:141` (`PyTypeCheckerInspection`): mixed `(int, float)` comparison `casual.p50_score * 2.0` -> fixed to strict integer multiplication `casual.p50_score * 2`.
4. `tools/leaderboard_verifier.py:335` (`PyUnreachableCodeInspection`): unreachable `return 2` following `parser.error(...)` (`NoReturn`) -> removed dead branch.

Re-running `bin/inspect.bat` verified **0 errors, 0 warnings, and 0 weak warnings** across all 7 Python modules and `calibration_report.json`.

### 3. Cross-Language Offline Integrity (TypeScript ↔ Python SHA-256)

Offline expo booths cannot rely on a remote database to prevent DevTools score tampering. We implemented an identical deterministic SHA-256 checksum pipeline in:
- `web/src/engine/checksum.ts` (pure TypeScript — works even under `file://` or plain `http://localhost` without `crypto.subtle`)
- `tools/leaderboard_verifier.py` (`hashlib.sha256` + human reaction lower-bound check `>= 95ms`)

Our automated Playwright E2E suite submits a live score through the browser UI, reads `localStorage`, and POSTs the payload to `tools/booth_server.py`'s `/api/verify-export` — confirming **100% cross-language verification with 0 flagged records**.

### 4. Automated QA & Zero-Cost Open-Source Media Pipeline

- **Automated Verification:** 17 `pytest` tests (`tools/tests/test_suite.py`) + headless Chromium Playwright E2E verifying 4-phase mouse gameplay, dual-tab `BroadcastChannel` Spectator Board sync, 12 consecutive zero-reload booth resets, and 0 layout overflow at `1920x1080` and `1280x800`.
- **Open-Source Narration:** Demo video voiceover generated locally on CPU using the Apache-2.0 **Kokoro ONNX** TTS model (`am_michael`), paired with a 100% original procedural synth pad and mastered to `-14.0 LUFS` / `<= -1.5 dBTP` via FFmpeg. Zero paid APIs ($0 cost) and zero personal voice or third-party copyrighted audio.
