import { getGradeForScore } from './balance';
import { computeEntryChecksum } from './checksum';
import type { BoothChannelEvent, LeaderboardEntry, LiveMatchTelemetry } from '../types/game';

export const BOOTH_CHANNEL_NAME = 'skyline9_booth_v1';
const STORAGE_KEY_BOARD = 'skyline9_leaderboard_v1';
const STORAGE_KEY_META = 'skyline9_session_meta_v1';
const STORAGE_KEY_TELEMETRY = 'skyline9_live_telemetry_v1';
const STORAGE_KEY_LAST_SUBMIT = 'skyline9_last_submit_v1';

interface SessionMeta {
  totalRunsToday: number;
  sessionStartedAt: string;
}

function buildSeedEntry(
  id: string,
  callsign: string,
  score: number,
  meanReactionMs: number,
  accuracyPct: number,
  disciplinePct: number,
  peakCombo: number,
  clutchPoints: number,
  recordedAt: string,
): LeaderboardEntry {
  const grade = getGradeForScore(score).grade;
  return {
    id,
    callsign,
    score,
    grade,
    meanReactionMs,
    accuracyPct,
    disciplinePct,
    peakCombo,
    clutchPoints,
    recordedAt,
    checksum: computeEntryChecksum(id, callsign, score, meanReactionMs, accuracyPct, peakCombo),
    isSeed: true,
  };
}

export function createBoothSeedEntries(): LeaderboardEntry[] {
  return [
    buildSeedEntry('seed-01', 'C9X', 41850, 194, 96.2, 100.0, 36, 12150, '2026-12-15T09:15:00Z'),
    buildSeedEntry('seed-02', 'SKY', 34600, 218, 93.4, 96.0, 29, 9820, '2026-12-15T09:28:00Z'),
    buildSeedEntry('seed-03', 'JB9', 27450, 246, 90.1, 95.0, 24, 7410, '2026-12-15T09:41:00Z'),
    buildSeedEntry('seed-04', 'ARC', 21300, 278, 86.5, 90.0, 19, 5680, '2026-12-15T09:53:00Z'),
    buildSeedEntry('seed-05', 'PLS', 15950, 314, 81.2, 85.0, 15, 4120, '2026-12-15T10:04:00Z'),
    buildSeedEntry('seed-06', 'NOA', 11800, 352, 76.8, 82.0, 12, 2940, '2026-12-15T10:12:00Z'),
  ];
}

function sortEntries(entries: LeaderboardEntry[]): LeaderboardEntry[] {
  return [...entries].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.meanReactionMs !== b.meanReactionMs) return a.meanReactionMs - b.meanReactionMs;
    return a.recordedAt.localeCompare(b.recordedAt);
  });
}

export function loadLeaderboard(): LeaderboardEntry[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_BOARD);
    if (!raw) {
      const seeds = createBoothSeedEntries();
      window.localStorage.setItem(STORAGE_KEY_BOARD, JSON.stringify(seeds));
      return seeds;
    }
    const parsed = JSON.parse(raw) as LeaderboardEntry[];
    if (!Array.isArray(parsed)) return createBoothSeedEntries();
    return sortEntries(parsed);
  } catch {
    return createBoothSeedEntries();
  }
}

export function loadSessionMeta(): SessionMeta {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_META);
    if (raw) {
      const parsed = JSON.parse(raw) as SessionMeta;
      if (typeof parsed.totalRunsToday === 'number') return parsed;
    }
  } catch {
    // ignore storage errors
  }
  const initial: SessionMeta = {
    totalRunsToday: 6,
    sessionStartedAt: new Date().toISOString(),
  };
  try {
    window.localStorage.setItem(STORAGE_KEY_META, JSON.stringify(initial));
  } catch {
    // ignore
  }
  return initial;
}

export function loadLiveTelemetry(): LiveMatchTelemetry {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_TELEMETRY);
    if (raw) {
      return JSON.parse(raw) as LiveMatchTelemetry;
    }
  } catch {
    // ignore
  }
  return {
    status: 'idle',
    score: 0,
    combo: 0,
    comboMultiplier: 1,
    timeRemainingSec: 60,
    phaseId: 'warmup',
    phaseName: 'STANDBY ATTRACT',
    surgeActive: false,
    meanReactionMs: 0,
    accuracyPct: 0,
    updatedAt: Date.now(),
  };
}

class BoothSyncHub {
  private channel: BroadcastChannel | null = null;

  private getChannel(): BroadcastChannel | null {
    if (typeof BroadcastChannel === 'undefined') return null;
    if (!this.channel) {
      this.channel = new BroadcastChannel(BOOTH_CHANNEL_NAME);
    }
    return this.channel;
  }

  public publish(event: BoothChannelEvent): void {
    const ch = this.getChannel();
    if (ch) {
      try {
        ch.postMessage(event);
      } catch {
        // Channel closed or restricted
      }
    }
  }

  public broadcastTelemetry(telemetry: LiveMatchTelemetry): void {
    try {
      window.localStorage.setItem(STORAGE_KEY_TELEMETRY, JSON.stringify(telemetry));
    } catch {
      // ignore quota
    }
    this.publish({ type: 'LIVE_TELEMETRY', telemetry });
  }

  public submitScore(params: {
    callsign: string;
    score: number;
    meanReactionMs: number;
    accuracyPct: number;
    disciplinePct: number;
    peakCombo: number;
    clutchPoints: number;
  }): { entry: LeaderboardEntry; rank: number; entries: LeaderboardEntry[]; totalRunsToday: number } {
    const sanitizedCallsign = params.callsign
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 3)
      .padEnd(3, 'X');

    const id = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const score = Math.max(0, Math.round(params.score));
    const meanReactionMs = Math.max(95, Math.round(params.meanReactionMs * 10) / 10);
    const accuracyPct = Math.max(0, Math.min(100, Math.round(params.accuracyPct * 10) / 10));
    const disciplinePct = Math.max(0, Math.min(100, Math.round(params.disciplinePct * 10) / 10));
    const peakCombo = Math.max(0, Math.round(params.peakCombo));
    const clutchPoints = Math.max(0, Math.min(score, Math.round(params.clutchPoints)));
    const grade = getGradeForScore(score).grade;

    const entry: LeaderboardEntry = {
      id,
      callsign: sanitizedCallsign,
      score,
      grade,
      meanReactionMs,
      accuracyPct,
      disciplinePct,
      peakCombo,
      clutchPoints,
      recordedAt: new Date().toISOString(),
      checksum: computeEntryChecksum(id, sanitizedCallsign, score, meanReactionMs, accuracyPct, peakCombo),
    };

    const existing = loadLeaderboard();
    const updated = sortEntries([...existing, entry]).slice(0, 100);
    const rank = updated.findIndex((item) => item.id === entry.id) + 1;

    const meta = loadSessionMeta();
    const totalRunsToday = meta.totalRunsToday + 1;

    try {
      window.localStorage.setItem(
        STORAGE_KEY_LAST_SUBMIT,
        JSON.stringify({ entryId: entry.id, rank, updatedAt: Date.now() }),
      );
      window.localStorage.setItem(STORAGE_KEY_BOARD, JSON.stringify(updated));
      window.localStorage.setItem(
        STORAGE_KEY_META,
        JSON.stringify({ ...meta, totalRunsToday }),
      );
    } catch {
      // ignore storage errors
    }

    this.publish({
      type: 'LEADERBOARD_UPDATE',
      entries: updated,
      latestEntryId: entry.id,
      latestRank: rank,
      totalRunsToday,
    });

    return { entry, rank, entries: updated, totalRunsToday };
  }

  public clearSession(reseed: boolean): LeaderboardEntry[] {
    const next = reseed ? createBoothSeedEntries() : [];
    const totalRunsToday = next.length;
    try {
      window.localStorage.setItem(STORAGE_KEY_BOARD, JSON.stringify(next));
      window.localStorage.setItem(
        STORAGE_KEY_META,
        JSON.stringify({ totalRunsToday, sessionStartedAt: new Date().toISOString() }),
      );
    } catch {
      // ignore
    }
    this.publish({ type: 'SESSION_RESET', entries: next, totalRunsToday });
    return next;
  }

  public subscribe(onEvent: (event: BoothChannelEvent) => void): () => void {
    let ch: BroadcastChannel | null = null;
    const handleMessage = (ev: MessageEvent<BoothChannelEvent>) => {
      if (ev.data && typeof ev.data === 'object' && 'type' in ev.data) {
        onEvent(ev.data);
      }
    };

    if (typeof BroadcastChannel !== 'undefined') {
      ch = new BroadcastChannel(BOOTH_CHANNEL_NAME);
      ch.addEventListener('message', handleMessage);
    }

    const handleStorage = (ev: StorageEvent) => {
      if (ev.key === STORAGE_KEY_BOARD) {
        const entries = loadLeaderboard();
        const meta = loadSessionMeta();
        let latestEntryId: string | undefined;
        let latestRank: number | undefined;
        try {
          const lastRaw = window.localStorage.getItem(STORAGE_KEY_LAST_SUBMIT);
          if (lastRaw) {
            const parsed = JSON.parse(lastRaw) as {
              entryId?: string;
              rank?: number;
              updatedAt?: number;
            };
            if (parsed.entryId && Date.now() - (parsed.updatedAt ?? 0) < 10000) {
              latestEntryId = parsed.entryId;
              latestRank = parsed.rank;
            }
          }
        } catch {
          // ignore
        }
        onEvent({
          type: 'LEADERBOARD_UPDATE',
          entries,
          latestEntryId,
          latestRank,
          totalRunsToday: meta.totalRunsToday,
        });
      } else if (ev.key === STORAGE_KEY_TELEMETRY && ev.newValue) {
        try {
          const telemetry = JSON.parse(ev.newValue) as LiveMatchTelemetry;
          onEvent({ type: 'LIVE_TELEMETRY', telemetry });
        } catch {
          // ignore
        }
      }
    };

    window.addEventListener('storage', handleStorage);

    return () => {
      window.removeEventListener('storage', handleStorage);
      if (ch) {
        ch.removeEventListener('message', handleMessage);
        ch.close();
      }
    };
  }
}

export const boothSync = new BoothSyncHub();

export function downloadBoothJson(entries: LeaderboardEntry[]): void {
  const payload = {
    game: 'SKYLINE9',
    exportedAt: new Date().toISOString(),
    author: 'Team NoA',
    entries,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `skyline9_booth_leaderboard_${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function downloadBoothCsv(entries: LeaderboardEntry[]): void {
  const header = 'rank,callsign,score,grade,mean_reaction_ms,accuracy_pct,discipline_pct,peak_combo,clutch_points,recorded_at,checksum';
  const rows = entries.map(
    (item, idx) =>
      `${idx + 1},${item.callsign},${item.score},${item.grade},${item.meanReactionMs.toFixed(1)},${item.accuracyPct.toFixed(1)},${item.disciplinePct.toFixed(1)},${item.peakCombo},${item.clutchPoints},${item.recordedAt},${item.checksum}`,
  );
  const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `skyline9_booth_leaderboard_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
