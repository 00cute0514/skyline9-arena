# SKYLINE9 — Cloud9 Reflex Arena

> **Cloud9 x JetBrains: Sky's The Limit Hackathon 2026 — Category 3: Event Mini Game**  
> Built by **Team NoA** · **MIT License** · **100% Original IP** · **$0 Paid APIs** · **Zero-Wi-Fi Offline Booth Ready**

**SKYLINE9** is a fast, 60-second esports reflex arcade mini-game engineered specifically for high-throughput Cloud9 live event booths. Anyone in the booth queue can walk up, grab a single mouse, understand the arena in two seconds with zero tutorial walls, and compete for a spot on a **dual-monitor, zero-Wi-Fi live Spectator Leaderboard**.

---

## Key Highlights

- **60-Second High-Replay Booth Circuit (4 Dynamic Phases):**
  1. **00–15s · WARMUP LOCK:** High-contrast sky-cyan Flick Nodes build immediate rhythm, rewarding sub-260ms reaction speed and center bullseye precision.
  2. **15–35s · SIGNAL DISCIPLINE:** Introduces crimson octagonal **Signal Breach** decoys (distinct by both shape and color for accessibility) — hold fire to earn `+75 DISCIPLINE`, misclick and break combo (`-180`).
  3. **35–50s · TRACK & FLICK:** Moving ice-cyan **Tracking Orbs** require smooth cursor tracking lock while flank nodes pressure your combo multiplier.
  4. **50–60s · OVERTIME CLUTCH:** Electric-amber **1.5x Overclock Cores** chain rapidly with up to `4.0x` combo caps and `1.4x` **Sky Surge Overdrive** (`Space` or Right-Click) for dramatic last-second booth comebacks.
- **Pro Reflex Scorecard & Calibrated Percentiles:** Every run outputs a grade (`S+` / `S` / `A` / `B` / `C`), Monte-Carlo calibrated booth standing (`TOP X.X%`), mean & fastest reaction time (`ms`), flick accuracy (`%`), peak combo, trigger discipline (`%`), clutch points, and player archetype badge.
- **Zero-Wi-Fi Dual-Monitor Live Leaderboard (`?mode=board`):** Open the dedicated **Spectator Board** on a second expo monitor. `BroadcastChannel` + `localStorage` dual-sync mirrors live match telemetry while a player is on stage and fires an instant **NEW CHALLENGER LOCKED IN** rank-up banner the moment a 3-letter arcade callsign is submitted — with zero internet or backend server required.
- **Built for Sustained Multi-Hour Booth Operations:**
  - 60fps HTML5 Canvas 2D renderer with zero external assets and 100% procedural Web Audio API synth SFX.
  - 1-click / `Space` instant reset between players + optional 25s Auto-Attract idle return.
  - Protected **Booth Staff Deck** (`STAFF` button or `Ctrl+Shift+B`, default PIN `0909`) with 2-second hold-to-clear safety, demo benchmark restore, and signed JSON/CSV export.
- **JetBrains PyCharm Companion Suite (`tools/`):**
  - Python 3.12 Monte-Carlo difficulty balancer (`10,000` simulated runs across 5 skill tiers) exporting a single-source-of-truth `web/src/config/balanceConfig.json`.
  - Cross-language SHA-256 leaderboard integrity verifier (`tools/leaderboard_verifier.py`) catching tampered scores and inhuman reaction times (`< 95ms`).
  - Zero-dependency local booth HTTP server (`tools/booth_server.py`) with `/api/health`, `/api/balance`, and `/api/verify-export`.
  - Portable `.idea/` project configuration with PyCharm Run Configurations and Inspection Profile verified at **0 warnings** via `bin/inspect.bat`.

---

## Architecture Overview

```text
app/
├── .idea/                         # Portable JetBrains PyCharm config ($PROJECT_DIR$ only)
│   ├── modules.xml
│   ├── skyline9.iml
│   ├── inspectionProfiles/Project_Default.xml
│   └── runConfigurations/         # Monte-Carlo Balancer, Pytest Suite, Leaderboard Verifier
├── tools/                         # Python 3.12 companion suite (zero third-party runtime deps)
│   ├── balance_config.py          # Single-source-of-truth balance schema & validator
│   ├── monte_carlo_balancer.py    # 10,000-run 5-tier simulator & percentile calibrator
│   ├── leaderboard_verifier.py    # SHA-256 tamper detector + CSV/Markdown staff exporter
│   ├── booth_server.py            # Offline localhost static + verification server
│   ├── calibration_report.json    # Generated 10,000-run calibration telemetry
│   └── tests/test_suite.py        # 17 unit & integration tests (pytest)
├── web/                           # React 18 + TypeScript + Vite 6 + Canvas 2D runtime
│   ├── src/
│   │   ├── config/balanceConfig.json  # Exported directly from Python balancer
│   │   ├── engine/
│   │   │   ├── arenaEngine.ts     # 60fps Canvas 2D gameplay + Attract Mode autopilot
│   │   │   ├── audio.ts           # 100% original procedural Web Audio synthesizer
│   │   │   ├── checksum.ts        # Pure-TS SHA-256 matching Python hashlib.sha256
│   │   │   ├── balance.ts         # Grade, percentile interpolation & archetype logic
│   │   │   └── leaderboard.ts     # BroadcastChannel + LocalStorage dual-monitor hub
│   │   ├── components/
│   │   │   ├── KioskApp.tsx       # Main player kiosk + Pro Reflex Scorecard
│   │   │   ├── SpectatorBoard.tsx # Second-monitor live leaderboard (?mode=board)
│   │   │   └── StaffDrawer.tsx    # Booth operations modal (PIN 0909, export, hold-clear)
│   │   └── styles/app.css         # Cloud9 Sky-Blue + Matte Obsidian broadcast HUD
│   └── dist/                      # Zero-backend static production build (base: './', .nojekyll)
├── pyproject.toml
├── LICENSE                        # MIT
├── AI_SHOWCASE.md
└── README.md
```

---

## Quick Start

### 1. Run the Offline Web Arena (Zero Backend Required)

```bash
cd web
npm install
npm run build
npm run preview
```

- **Player Kiosk:** Open `http://localhost:4173/`
- **Second-Monitor Spectator Board:** Open `http://localhost:4173/?mode=board` in a second window/screen (or click **SPECTATOR BOARD** in the top bar).

### 2. Run with the Zero-Dependency Python Booth Server

```bash
python -m tools.booth_server --dist web/dist --port 8090
```

- Serves the static bundle at `http://127.0.0.1:8090/`
- Exposes local offline endpoints: `GET /api/health`, `GET /api/balance`, `POST /api/verify-export`

### 3. Re-Calibrate Difficulty & Run Tests in JetBrains PyCharm

Open `app/` in **JetBrains PyCharm Community Edition**, select a Python 3.12 interpreter, and use the pre-configured Run Configurations:

```bash
# Run 10,000-run Monte-Carlo balance calibration & sync web/src/config/balanceConfig.json
python -m tools.monte_carlo_balancer --runs-per-tier 2000 --export web/src/config/balanceConfig.json --report tools/calibration_report.json

# Run full unit & integration test suite (17 tests)
pytest -v

# Verify an exported offline booth leaderboard JSON
python -m tools.leaderboard_verifier --sample --out-md sample_booth_report.md
```

---

## Calibrated 5-Tier Score Distribution (10,000 Simulated Runs, Seed `20260909`)

| Skill Archetype | p10 Score | Median (p50) | p90 Score | Mean Reaction | Mean Accuracy |
| :--- | ---: | ---: | ---: | ---: | ---: |
| Casual Expo Visitor | 6,694 | 8,310 | 10,259 | 435.1 ms | 65.1% |
| Weekend FPS Player | 11,774 | 14,155 | 17,859 | 340.0 ms | 77.1% |
| Competitive Ranked | 17,623 | 21,844 | 28,672 | 271.9 ms | 86.8% |
| Collegiate / Semi-Pro | 25,473 | 32,775 | 42,990 | 224.1 ms | 93.6% |
| Cloud9 Pro Stage Aim | 33,738 | 43,414 | 53,096 | 188.0 ms | 97.3% |

- **Grade Cutlines:** `S+ >= 41,000` (top 3.48% of weighted booth visitors) · `S >= 28,000` · `A >= 17,500` · `B >= 10,500` · `C >= 0`

---

## Original IP & License

All visuals, typography layouts, HTML5 Canvas 2D geometry, procedural Web Audio synthesis, and Python/TypeScript code are 100% original creations by **Team NoA** released under the [MIT License](LICENSE). No Riot Games assets, characters, logos, or third-party copyrighted audio are included.
