import rawBalanceConfig from '../config/balanceConfig.json';
import type { BalanceProfile, GradeThreshold, PhaseSpec } from '../types/game';

export const BALANCE_PROFILE: BalanceProfile = rawBalanceConfig as BalanceProfile;

export function getPhaseAtTime(elapsedSec: number): PhaseSpec {
  for (const phase of BALANCE_PROFILE.phases) {
    if (elapsedSec >= phase.start_sec && elapsedSec < phase.end_sec) {
      return phase;
    }
  }
  return BALANCE_PROFILE.phases[BALANCE_PROFILE.phases.length - 1];
}

export function getGradeForScore(score: number): GradeThreshold {
  for (const threshold of BALANCE_PROFILE.grades) {
    if (score >= threshold.min_score) {
      return threshold;
    }
  }
  return BALANCE_PROFILE.grades[BALANCE_PROFILE.grades.length - 1];
}

export function estimateTopPercentile(score: number): number {
  const anchors = BALANCE_PROFILE.percentile_curve;
  if (anchors.length === 0) return 50.0;
  if (score <= anchors[0].score) return anchors[0].top_percent;
  if (score >= anchors[anchors.length - 1].score) return anchors[anchors.length - 1].top_percent;

  for (let i = 0; i < anchors.length - 1; i += 1) {
    const low = anchors[i];
    const high = anchors[i + 1];
    if (score >= low.score && score <= high.score) {
      const span = Math.max(1, high.score - low.score);
      const ratio = (score - low.score) / span;
      return Math.round((low.top_percent + ratio * (high.top_percent - low.top_percent)) * 10) / 10;
    }
  }
  return anchors[anchors.length - 1].top_percent;
}

export function classifyPlayerArchetype(metrics: {
  meanReactionMs: number;
  accuracyPct: number;
  disciplinePct: number;
  clutchPoints: number;
  totalScore: number;
  tracksCompleted: number;
}): { title: string; desc: string } {
  const clutchShare = metrics.totalScore > 0 ? metrics.clutchPoints / metrics.totalScore : 0;
  if (metrics.meanReactionMs <= 235 && metrics.accuracyPct >= 88) {
    return {
      title: 'HYPER FLICKER',
      desc: 'Lightning-fast first-frame acquisition with surgical crosshair snap.',
    };
  }
  if (metrics.disciplinePct >= 96 && metrics.accuracyPct >= 90) {
    return {
      title: 'ICEMAN DISCIPLINE',
      desc: 'Zero wasted clicks and iron trigger discipline under breach pressure.',
    };
  }
  if (clutchShare >= 0.30 && metrics.clutchPoints >= 4500) {
    return {
      title: 'CLUTCH ARCHITECT',
      desc: 'Thrives in the final 10-second Overtime Clutch when multipliers peak.',
    };
  }
  if (metrics.tracksCompleted >= 4) {
    return {
      title: 'ORBITAL TRACKER',
      desc: 'Silky micro-tracking lock across moving targets without dropping combo.',
    };
  }
  return {
    title: 'SKYLINE CONTENDER',
    desc: 'Balanced arena tempo — push reaction speed under 260ms to break into S tier.',
  };
}
