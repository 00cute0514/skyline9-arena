export interface PhaseSpec {
  phase_id: 'warmup' | 'discipline' | 'track' | 'clutch' | string;
  name: string;
  tagline: string;
  start_sec: number;
  end_sec: number;
  spawn_interval_ms: number;
  target_lifetime_ms: number;
  target_radius_px: number;
  max_concurrent: number;
  decoy_chance: number;
  track_chance: number;
  overclock_chance: number;
  combo_cap: number;
}

export interface ScoringSpec {
  base_flick_points: number;
  perfect_bonus: number;
  great_bonus: number;
  bullseye_bonus: number;
  decoy_dodge_bonus: number;
  decoy_penalty: number;
  track_tick_points: number;
  track_complete_bonus: number;
  overclock_multiplier: number;
  surge_multiplier: number;
  perfect_reaction_ms: number;
  great_reaction_ms: number;
  bullseye_ratio: number;
}

export interface GradeThreshold {
  grade: string;
  min_score: number;
  label: string;
  accent_hex: string;
}

export interface PercentileAnchor {
  score: number;
  top_percent: number;
}

export interface BalanceProfile {
  schema_version: string;
  game_title: string;
  run_duration_sec: number;
  surge_charge_per_hit: number;
  surge_duration_sec: number;
  phases: PhaseSpec[];
  scoring: ScoringSpec;
  grades: GradeThreshold[];
  percentile_curve: PercentileAnchor[];
  calibration_meta: {
    calibrated: boolean;
    seed: number;
    runs_per_tier?: number;
    total_simulated_runs: number;
  };
}

export type TargetKind = 'flick' | 'decoy' | 'track' | 'overclock';

export interface ActiveTargetSnapshot {
  id: number;
  kind: TargetKind;
  x: number;
  y: number;
  radius: number;
  progress: number;
  trackProgress: number;
}

export interface LiveHudState {
  phaseId: string;
  phaseName: string;
  phaseTagline: string;
  timeRemainingSec: number;
  elapsedSec: number;
  score: number;
  combo: number;
  comboMultiplier: number;
  peakCombo: number;
  surgeCharge: number;
  surgeActive: boolean;
  surgeRemainingSec: number;
  accuracyPct: number;
  meanReactionMs: number;
  disciplinePct: number;
  clutchPoints: number;
  isClutch: boolean;
  lastCallout: string;
}

export interface RunSummary {
  runId: string;
  score: number;
  grade: string;
  gradeLabel: string;
  gradeAccent: string;
  topPercent: number;
  archetypeTitle: string;
  archetypeDesc: string;
  meanReactionMs: number;
  fastestReactionMs: number;
  accuracyPct: number;
  disciplinePct: number;
  peakCombo: number;
  clutchPoints: number;
  hits: number;
  shots: number;
  decoysDodged: number;
  decoysHit: number;
  tracksCompleted: number;
  surgesTriggered: number;
  phaseBreakdown: {
    warmup: number;
    discipline: number;
    track: number;
    clutch: number;
  };
}

export interface LeaderboardEntry {
  id: string;
  callsign: string;
  score: number;
  grade: string;
  meanReactionMs: number;
  accuracyPct: number;
  disciplinePct: number;
  peakCombo: number;
  clutchPoints: number;
  recordedAt: string;
  checksum: string;
  isSeed?: boolean;
}

export interface LiveMatchTelemetry {
  status: 'idle' | 'playing' | 'result';
  score: number;
  combo: number;
  comboMultiplier: number;
  timeRemainingSec: number;
  phaseId: string;
  phaseName: string;
  surgeActive: boolean;
  meanReactionMs: number;
  accuracyPct: number;
  updatedAt: number;
}

export type BoothChannelEvent =
  | {
      type: 'LEADERBOARD_UPDATE';
      entries: LeaderboardEntry[];
      latestEntryId?: string;
      latestRank?: number;
      totalRunsToday: number;
    }
  | {
      type: 'LIVE_TELEMETRY';
      telemetry: LiveMatchTelemetry;
    }
  | {
      type: 'SESSION_RESET';
      entries: LeaderboardEntry[];
      totalRunsToday: number;
    };
