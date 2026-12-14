import React, { useEffect, useMemo, useState } from 'react';
import { synthAudio } from '../engine/audio';
import { BALANCE_PROFILE, getGradeForScore } from '../engine/balance';
import {
  boothSync,
  loadLeaderboard,
  loadLiveTelemetry,
  loadSessionMeta,
} from '../engine/leaderboard';
import type { LeaderboardEntry, LiveMatchTelemetry } from '../types/game';

export const SpectatorBoard: React.FC = () => {
  const [entries, setEntries] = useState<LeaderboardEntry[]>(() => loadLeaderboard());
  const [totalRunsToday, setTotalRunsToday] = useState<number>(
    () => loadSessionMeta().totalRunsToday,
  );
  const [telemetry, setTelemetry] = useState<LiveMatchTelemetry>(() => loadLiveTelemetry());
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [rankUpBanner, setRankUpBanner] = useState<{
    callsign: string;
    rank: number;
    score: number;
    grade: string;
  } | null>(null);
  const [muted, setMuted] = useState<boolean>(true);

  useEffect(() => {
    synthAudio.setMuted(muted);
  }, [muted]);

  useEffect(() => {
    const unsubscribe = boothSync.subscribe((event) => {
      if (event.type === 'LEADERBOARD_UPDATE') {
        setEntries(event.entries);
        setTotalRunsToday(event.totalRunsToday);
        if (event.latestEntryId) {
          setHighlightId(event.latestEntryId);
          const foundIdx = event.entries.findIndex((item) => item.id === event.latestEntryId);
          if (foundIdx >= 0) {
            const latest = event.entries[foundIdx];
            setRankUpBanner({
              callsign: latest.callsign,
              rank: event.latestRank ?? foundIdx + 1,
              score: latest.score,
              grade: latest.grade,
            });
            synthAudio.playRankUp();
          }
        }
      } else if (event.type === 'LIVE_TELEMETRY') {
        setTelemetry(event.telemetry);
      } else if (event.type === 'SESSION_RESET') {
        setEntries(event.entries);
        setTotalRunsToday(event.totalRunsToday);
        setHighlightId(null);
        setRankUpBanner(null);
      }
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!rankUpBanner) return;
    const timer = window.setTimeout(() => setRankUpBanner(null), 7000);
    return () => window.clearTimeout(timer);
  }, [rankUpBanner]);

  const sessionStats = useMemo(() => {
    if (entries.length === 0) {
      return { bestScore: 0, fastestRx: 0, avgScore: 0, sPlusCount: 0 };
    }
    const bestScore = entries[0].score;
    const fastestRx = Math.min(...entries.map((e) => e.meanReactionMs));
    const avgScore = Math.round(
      entries.reduce((sum, item) => sum + item.score, 0) / entries.length,
    );
    const sPlusCount = entries.filter((e) => e.grade === 'S+').length;
    return { bestScore, fastestRx, avgScore, sPlusCount };
  }, [entries]);

  const topTen = entries.slice(0, 10);
  const isLiveMatch = telemetry.status === 'playing' && Date.now() - telemetry.updatedAt < 8000;
  const liveProgressPct = Math.max(
    0,
    Math.min(100, ((60 - telemetry.timeRemainingSec) / 60) * 100),
  );

  return (
    <div className="board-shell" data-testid="spectator-board">
      <header className="board-header">
        <div className="brand-lockup">
          <div className="brand-emblem" aria-hidden="true">
            <span className="emblem-ring" />
            <span className="emblem-core" />
          </div>
          <div>
            <div className="eyebrow-row">
              <span className="eyebrow">CLOUD9 x JETBRAINS EXPO BOOTH WALL</span>
              <span className="sync-pill">
                <span className="pulse-dot" /> ZERO-WI-FI LOCAL SYNC ACTIVE
              </span>
            </div>
            <h1 className="board-title">SKYLINE9 // LIVE SPECTATOR LEADERBOARD</h1>
          </div>
        </div>

        <div className="board-header-actions">
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setMuted((prev) => !prev)}
          >
            {muted ? 'SFX: MUTED' : 'SFX: ON'}
          </button>
          <a className="btn-secondary" href="./">
            OPEN KIOSK ARENA
          </a>
        </div>
      </header>

      {rankUpBanner && (
        <div className="rankup-banner" data-testid="rankup-banner">
          <span className="rankup-tag">NEW CHALLENGER LOCKED IN</span>
          <strong>
            #{rankUpBanner.rank} {rankUpBanner.callsign}
          </strong>
          <span className="rankup-score">{rankUpBanner.score.toLocaleString()} PTS</span>
          <span className={`grade-chip grade-${rankUpBanner.grade.replace('+', 'plus')}`}>
            {rankUpBanner.grade}
          </span>
        </div>
      )}

      <main className="board-grid">
        <section className="board-wall-panel">
          <div className="panel-head">
            <div>
              <h2>DAILY TOP 10 STANDINGS</h2>
              <p className="muted-copy">
                60-Second Reflex Circuit · Calibrated via {BALANCE_PROFILE.calibration_meta.total_simulated_runs.toLocaleString()} Monte-Carlo Runs
              </p>
            </div>
            <div className="cutline-badge">
              S+ CUTLINE: <strong>{BALANCE_PROFILE.grades[0].min_score.toLocaleString()}</strong>
            </div>
          </div>

          <div className="board-table-wrap">
            <table className="board-table" data-testid="leaderboard-table">
              <thead>
                <tr>
                  <th>RANK</th>
                  <th>CALLSIGN</th>
                  <th>GRADE</th>
                  <th className="num">SCORE</th>
                  <th className="num">REACTION</th>
                  <th className="num">ACCURACY</th>
                  <th className="num">DISCIPLINE</th>
                  <th className="num">COMBO</th>
                </tr>
              </thead>
              <tbody>
                {topTen.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="empty-board-cell">
                      BOOTH WALL CLEARED — STEP UP TO THE KIOSK TO CLAIM #1
                    </td>
                  </tr>
                ) : (
                  topTen.map((row, idx) => {
                    const gradeObj = getGradeForScore(row.score);
                    const isHighlighted = row.id === highlightId;
                    return (
                      <tr
                        key={row.id}
                        className={`${idx === 0 ? 'rank-one' : ''} ${isHighlighted ? 'row-new-entry' : ''}`}
                        data-callsign={row.callsign}
                      >
                        <td className="rank-col">#{idx + 1}</td>
                        <td className="callsign-col">
                          <span className="callsign-badge">{row.callsign}</span>
                        </td>
                        <td>
                          <span
                            className="grade-chip"
                            style={{
                              borderColor: gradeObj.accent_hex,
                              color: gradeObj.accent_hex,
                            }}
                          >
                            {row.grade}
                          </span>
                        </td>
                        <td className="num score-col">{row.score.toLocaleString()}</td>
                        <td className="num">{Math.round(row.meanReactionMs)} ms</td>
                        <td className="num">{row.accuracyPct.toFixed(1)}%</td>
                        <td className="num">{row.disciplinePct.toFixed(0)}%</td>
                        <td className="num">{row.peakCombo}x</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        <aside className="board-side-column">
          <section className={`live-feed-card ${isLiveMatch ? 'feed-active' : ''}`}>
            <div className="live-feed-head">
              <span className="eyebrow">KIOSK STAGE 01 FEED</span>
              <span className={`live-state-pill ${isLiveMatch ? 'live-on' : ''}`}>
                {isLiveMatch ? 'LIVE RUN IN PROGRESS' : 'STANDBY / ATTRACT'}
              </span>
            </div>

            <div className="live-score-hero">
              <span className="muted-copy">LIVE SCORE</span>
              <strong data-testid="board-live-score">
                {telemetry.score.toLocaleString()}
              </strong>
            </div>

            <div className="live-phase-bar">
              <div className="live-phase-meta">
                <span>{telemetry.phaseName}</span>
                <strong>{telemetry.timeRemainingSec.toFixed(1)}s</strong>
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${liveProgressPct}%` }} />
              </div>
            </div>

            <div className="live-metrics-row">
              <div className="mini-stat">
                <span>COMBO</span>
                <strong>
                  {telemetry.combo}x ({telemetry.comboMultiplier.toFixed(1)}x)
                </strong>
              </div>
              <div className="mini-stat">
                <span>AVG RX</span>
                <strong>
                  {telemetry.meanReactionMs > 0 ? `${telemetry.meanReactionMs}ms` : '--'}
                </strong>
              </div>
              <div className="mini-stat">
                <span>ACCURACY</span>
                <strong>{telemetry.accuracyPct.toFixed(0)}%</strong>
              </div>
            </div>

            {telemetry.surgeActive && (
              <div className="surge-alert-strip">SKY SURGE OVERDRIVE · 1.4x MULTIPLIER ACTIVE</div>
            )}
          </section>

          <section className="booth-telemetry-card">
            <h3>BOOTH SESSION TELEMETRY</h3>
            <div className="telemetry-grid">
              <div className="mini-stat">
                <span>TOTAL RUNS TODAY</span>
                <strong data-testid="board-total-runs">{totalRunsToday}</strong>
              </div>
              <div className="mini-stat">
                <span>TOP SCORE</span>
                <strong className="accent-cyan">{sessionStats.bestScore.toLocaleString()}</strong>
              </div>
              <div className="mini-stat">
                <span>FASTEST AVG RX</span>
                <strong className="accent-mint">
                  {sessionStats.fastestRx > 0 ? `${Math.round(sessionStats.fastestRx)} ms` : '--'}
                </strong>
              </div>
              <div className="mini-stat">
                <span>BOOTH AVERAGE</span>
                <strong>{sessionStats.avgScore.toLocaleString()}</strong>
              </div>
            </div>
            <div className="booth-footer-note">
              <span>BroadcastChannel + LocalStorage Dual Sync</span>
              <span>Team NoA · MIT</span>
            </div>
          </section>
        </aside>
      </main>
    </div>
  );
};
