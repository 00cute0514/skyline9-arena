import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArenaEngine } from '../engine/arenaEngine';
import { synthAudio } from '../engine/audio';
import { BALANCE_PROFILE } from '../engine/balance';
import { boothSync, loadLeaderboard, loadSessionMeta } from '../engine/leaderboard';
import type { LeaderboardEntry, LiveHudState, RunSummary } from '../types/game';
import { StaffDrawer } from './StaffDrawer';

type ScreenState = 'title' | 'playing' | 'result';

const INITIAL_HUD: LiveHudState = {
  phaseId: 'warmup',
  phaseName: 'WARMUP LOCK',
  phaseTagline: 'Acquire sky nodes. Build instant rhythm.',
  timeRemainingSec: BALANCE_PROFILE.run_duration_sec,
  elapsedSec: 0,
  score: 0,
  combo: 0,
  comboMultiplier: 1.0,
  peakCombo: 0,
  surgeCharge: 0,
  surgeActive: false,
  surgeRemainingSec: 0,
  accuracyPct: 100,
  meanReactionMs: 0,
  disciplinePct: 100,
  clutchPoints: 0,
  isClutch: false,
  lastCallout: 'STEP UP — CLICK TO BEGIN',
};

const AUTO_ATTRACT_IDLE_SEC = 25;

export const KioskApp: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<ArenaEngine | null>(null);
  const lastTelemetryPushRef = useRef<number>(0);

  const [screen, setScreen] = useState<ScreenState>('title');
  const [hud, setHud] = useState<LiveHudState>(INITIAL_HUD);
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [phaseBanner, setPhaseBanner] = useState<{
    name: string;
    tagline: string;
    isClutch: boolean;
  } | null>(null);

  const [entries, setEntries] = useState<LeaderboardEntry[]>(() => loadLeaderboard());
  const [totalRunsToday, setTotalRunsToday] = useState<number>(
    () => loadSessionMeta().totalRunsToday,
  );
  const [callsign, setCallsign] = useState<string>('');
  const [submittedRank, setSubmittedRank] = useState<number | null>(null);
  const [submittedTag, setSubmittedTag] = useState<string>('');

  const [muted, setMuted] = useState<boolean>(false);
  const [staffOpen, setStaffOpen] = useState<boolean>(false);
  const [autoAttractEnabled, setAutoAttractEnabled] = useState<boolean>(true);
  const [idleCountdownSec, setIdleCountdownSec] = useState<number>(AUTO_ATTRACT_IDLE_SEC);
  const [resetCount, setResetCount] = useState<number>(0);

  const customDurationSec = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    const val = Number(params.get('runSec'));
    return Number.isFinite(val) && val >= 8 && val <= 120 ? val : undefined;
  }, []);

  useEffect(() => {
    synthAudio.setMuted(muted);
  }, [muted]);

  useEffect(() => {
    const unsubscribe = boothSync.subscribe((event) => {
      if (event.type === 'LEADERBOARD_UPDATE' || event.type === 'SESSION_RESET') {
        setEntries(event.entries);
        setTotalRunsToday(event.totalRunsToday);
      }
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const engine = new ArenaEngine(canvas, {
      onHudUpdate: (nextHud) => {
        setHud(nextHud);
        const now = Date.now();
        if (now - lastTelemetryPushRef.current >= 120) {
          lastTelemetryPushRef.current = now;
          boothSync.broadcastTelemetry({
            status: 'playing',
            score: nextHud.score,
            combo: nextHud.combo,
            comboMultiplier: nextHud.comboMultiplier,
            timeRemainingSec: nextHud.timeRemainingSec,
            phaseId: nextHud.phaseId,
            phaseName: nextHud.phaseName,
            surgeActive: nextHud.surgeActive,
            meanReactionMs: nextHud.meanReactionMs,
            accuracyPct: nextHud.accuracyPct,
            updatedAt: now,
          });
        }
      },
      onPhaseBanner: (name, tagline, isClutch) => {
        setPhaseBanner({ name, tagline, isClutch });
      },
      onRunComplete: (runSummary) => {
        setSummary(runSummary);
        setCallsign('');
        setSubmittedRank(null);
        setSubmittedTag('');
        setIdleCountdownSec(AUTO_ATTRACT_IDLE_SEC);
        setScreen('result');
        boothSync.broadcastTelemetry({
          status: 'result',
          score: runSummary.score,
          combo: runSummary.peakCombo,
          comboMultiplier: 1.0,
          timeRemainingSec: 0,
          phaseId: 'clutch',
          phaseName: `FINISHED · GRADE ${runSummary.grade}`,
          surgeActive: false,
          meanReactionMs: runSummary.meanReactionMs,
          accuracyPct: runSummary.accuracyPct,
          updatedAt: Date.now(),
        });
      },
    });

    engineRef.current = engine;
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!phaseBanner) return;
    const timer = window.setTimeout(() => setPhaseBanner(null), 2200);
    return () => window.clearTimeout(timer);
  }, [phaseBanner]);

  const handleStartRun = useCallback(() => {
    setSummary(null);
    setSubmittedRank(null);
    setSubmittedTag('');
    setStaffOpen(false);
    setScreen('playing');
    setResetCount((c) => c + 1);
    engineRef.current?.startRun(customDurationSec);
  }, [customDurationSec]);

  const handleReturnToTitle = useCallback(() => {
    setSummary(null);
    setSubmittedRank(null);
    setSubmittedTag('');
    setScreen('title');
    engineRef.current?.startAttractMode();
    boothSync.broadcastTelemetry({
      status: 'idle',
      score: 0,
      combo: 0,
      comboMultiplier: 1,
      timeRemainingSec: BALANCE_PROFILE.run_duration_sec,
      phaseId: 'warmup',
      phaseName: 'STANDBY ATTRACT',
      surgeActive: false,
      meanReactionMs: 0,
      accuracyPct: 0,
      updatedAt: Date.now(),
    });
  }, []);

  // Auto-attract idle countdown on result screen
  useEffect(() => {
    if (screen !== 'result' || !autoAttractEnabled || staffOpen) return undefined;
    const interval = window.setInterval(() => {
      setIdleCountdownSec((prev) => {
        if (prev <= 1) {
          window.clearInterval(interval);
          handleReturnToTitle();
          return AUTO_ATTRACT_IDLE_SEC;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [screen, autoAttractEnabled, staffOpen, handleReturnToTitle]);

  // Global keyboard shortcuts (Space to start/replay, Ctrl+Shift+B for staff drawer)
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.ctrlKey && ev.shiftKey && ev.code === 'KeyB') {
        ev.preventDefault();
        setStaffOpen((open) => !open);
        return;
      }
      if (staffOpen) return;

      const targetTag = (ev.target as HTMLElement | null)?.tagName;
      if (targetTag === 'INPUT' || targetTag === 'TEXTAREA') return;

      if (screen === 'title' && (ev.code === 'Space' || ev.code === 'Enter')) {
        ev.preventDefault();
        handleStartRun();
      } else if (screen === 'result' && submittedRank !== null && ev.code === 'Space') {
        ev.preventDefault();
        handleStartRun();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [screen, staffOpen, submittedRank, handleStartRun]);

  const handleCallsignSubmit = (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!summary || submittedRank !== null) return;
    const clean = callsign.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3);
    if (clean.length === 0) return;

    const result = boothSync.submitScore({
      callsign: clean,
      score: summary.score,
      meanReactionMs: summary.meanReactionMs,
      accuracyPct: summary.accuracyPct,
      disciplinePct: summary.disciplinePct,
      peakCombo: summary.peakCombo,
      clutchPoints: summary.clutchPoints,
    });
    setEntries(result.entries);
    setTotalRunsToday(result.totalRunsToday);
    setSubmittedRank(result.rank);
    setSubmittedTag(result.entry.callsign);
    setIdleCountdownSec(AUTO_ATTRACT_IDLE_SEC);
  };

  const openSpectatorWindow = () => {
    const url = new URL(window.location.href);
    url.searchParams.set('mode', 'board');
    url.searchParams.delete('runSec');
    window.open(url.toString(), 'skyline9_spectator_board', 'noopener');
  };

  const topThree = entries.slice(0, 3);

  return (
    <div
      className={`kiosk-shell ${screen === 'playing' ? 'is-playing' : ''}`}
      data-screen={screen}
      data-reset-count={resetCount}
    >
      <canvas ref={canvasRef} className="arena-canvas" data-testid="arena-canvas" />

      {/* TOP BAR (Always visible, crisp, non-overlapping) */}
      <header className="top-hud">
        <div className="hud-brand">
          <div className="brand-emblem small" aria-hidden="true">
            <span className="emblem-ring" />
            <span className="emblem-core" />
          </div>
          <div>
            <span className="hud-title">SKYLINE9</span>
            <span className="hud-sub">CLOUD9 REFLEX ARENA</span>
          </div>
        </div>

        {screen === 'playing' ? (
          <div className="hud-center-cluster">
            <div className={`phase-pill ${hud.isClutch ? 'clutch-active' : ''}`}>
              <span className="phase-dot" />
              <span>{hud.phaseName}</span>
            </div>
            <div className={`timer-readout ${hud.timeRemainingSec <= 10 ? 'timer-clutch' : ''}`} data-testid="hud-timer">
              {hud.timeRemainingSec.toFixed(1)}s
            </div>
            <div className="score-readout" data-testid="hud-score">
              <span className="readout-label">SCORE</span>
              <strong>{hud.score.toLocaleString()}</strong>
            </div>
            <div className="combo-readout" data-testid="hud-combo">
              <span className="readout-label">COMBO</span>
              <strong>
                {hud.combo}x <em>({hud.comboMultiplier.toFixed(1)}x)</em>
              </strong>
            </div>
          </div>
        ) : (
          <div className="hud-center-status">
            <span className="sync-pill">
              <span className="pulse-dot" /> OFFLINE BOOTH READY · {totalRunsToday} RUNS TODAY
            </span>
          </div>
        )}

        <div className="hud-actions">
          {screen === 'playing' && (
            <button
              type="button"
              className="btn-ghost"
              onClick={handleReturnToTitle}
              data-testid="btn-abort-reset"
            >
              RESET
            </button>
          )}
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setMuted((prev) => !prev)}
            data-testid="btn-mute"
          >
            {muted ? 'AUDIO OFF' : 'AUDIO ON'}
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={openSpectatorWindow}
            data-testid="btn-open-board"
          >
            SPECTATOR BOARD
          </button>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setStaffOpen(true)}
            data-testid="btn-staff"
          >
            STAFF
          </button>
        </div>
      </header>

      {/* PHASE TRANSITION BANNER */}
      {screen === 'playing' && phaseBanner && (
        <div className={`phase-banner ${phaseBanner.isClutch ? 'banner-clutch' : ''}`}>
          <span className="eyebrow">{phaseBanner.isClutch ? 'FINAL 10 SECONDS' : 'NEXT CIRCUIT'}</span>
          <strong>{phaseBanner.name}</strong>
          <span>{phaseBanner.tagline}</span>
        </div>
      )}

      {/* BOTTOM TACTICAL BAR DURING GAMEPLAY */}
      {screen === 'playing' && (
        <footer className="play-footer">
          <div className="footer-metrics">
            <span>
              AVG RX: <strong>{hud.meanReactionMs > 0 ? `${hud.meanReactionMs}ms` : '--'}</strong>
            </span>
            <span>
              ACC: <strong>{hud.accuracyPct.toFixed(0)}%</strong>
            </span>
            <span>
              DISCIPLINE: <strong>{hud.disciplinePct.toFixed(0)}%</strong>
            </span>
          </div>

          <button
            type="button"
            className={`surge-bar-btn ${hud.surgeActive ? 'surge-live' : hud.surgeCharge >= 100 ? 'surge-ready' : ''}`}
            onClick={() => engineRef.current?.tryActivateSurge()}
            data-testid="btn-surge"
          >
            <div
              className="surge-bar-fill"
              style={{ width: `${hud.surgeActive ? 100 : hud.surgeCharge}%` }}
            />
            <span className="surge-bar-label">
              {hud.surgeActive
                ? `SKY SURGE LIVE · ${hud.surgeRemainingSec.toFixed(1)}s (1.4x)`
                : hud.surgeCharge >= 100
                  ? 'SKY SURGE READY — SPACE / RIGHT-CLICK'
                  : `SKY SURGE CHARGE · ${hud.surgeCharge}%`}
            </span>
          </button>

          <div className="footer-callout">{hud.lastCallout}</div>
        </footer>
      )}

      {/* TITLE / ATTRACT OVERLAY */}
      {screen === 'title' && (
        <main className="overlay-center" data-testid="title-screen">
          <div className="title-card">
            <div className="title-eyebrow-row">
              <span className="eyebrow">CLOUD9 x JETBRAINS · EVENT MINI GAME</span>
              <span className="duration-tag">60s CIRCUIT · MOUSE ONLY</span>
            </div>

            <h1 className="hero-title">SKYLINE9</h1>
            <p className="hero-subtitle">
              Flick cyan nodes, hold fire on crimson breaches, track moving orbs, and survive the
              10-second <strong>Overtime Clutch</strong>.
            </p>

            <div className="mechanic-strip">
              <div className="mech-pill cyan">
                <span className="mech-icon circle" />
                <div>
                  <strong>FLICK NODE</strong>
                  <span>Click fast · Bullseye bonus</span>
                </div>
              </div>
              <div className="mech-pill crimson">
                <span className="mech-icon octagon" />
                <div>
                  <strong>SIGNAL BREACH</strong>
                  <span>Do NOT click · +75 discipline</span>
                </div>
              </div>
              <div className="mech-pill ice">
                <span className="mech-icon ring" />
                <div>
                  <strong>TRACK ORB</strong>
                  <span>Hover-follow to lock</span>
                </div>
              </div>
              <div className="mech-pill amber">
                <span className="mech-icon diamond" />
                <div>
                  <strong>OVERCLOCK 1.5x</strong>
                  <span>Overtime Clutch finale</span>
                </div>
              </div>
            </div>

            <div className="cta-row">
              <button
                type="button"
                className="btn-hero"
                onClick={handleStartRun}
                data-testid="btn-start-run"
              >
                PLAY 60s ARENA RUN
                <span className="key-hint">SPACE</span>
              </button>
            </div>

            <div className="mini-leaderboard">
              <div className="mini-lb-head">
                <span>TODAY&apos;S BOOTH PODIUM</span>
                <span>ZERO-WI-FI LOCAL WALL</span>
              </div>
              <div className="podium-row">
                {topThree.length === 0 ? (
                  <span className="muted-copy">No runs recorded yet — claim #1!</span>
                ) : (
                  topThree.map((entry, idx) => (
                    <div key={entry.id} className="podium-chip">
                      <span className="podium-rank">#{idx + 1}</span>
                      <strong>{entry.callsign}</strong>
                      <span className="podium-score">{entry.score.toLocaleString()}</span>
                      <span className="podium-rx">{Math.round(entry.meanReactionMs)}ms</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </main>
      )}

      {/* PRO REFLEX SCORECARD RESULT OVERLAY */}
      {screen === 'result' && summary && (
        <main className="overlay-center" data-testid="result-screen">
          <div className="result-card">
            <div className="result-top">
              <div>
                <span className="eyebrow">PRO REFLEX SCORECARD · 60s CIRCUIT COMPLETE</span>
                <h2 className="result-archetype">{summary.archetypeTitle}</h2>
                <p className="muted-copy">{summary.archetypeDesc}</p>
              </div>
              <div
                className="grade-medal"
                style={{
                  borderColor: summary.gradeAccent,
                  boxShadow: `0 0 28px ${summary.gradeAccent}33`,
                }}
              >
                <span className="grade-letter" style={{ color: summary.gradeAccent }} data-testid="result-grade">
                  {summary.grade}
                </span>
                <span className="grade-caption">{summary.gradeLabel}</span>
              </div>
            </div>

            <div className="result-score-strip">
              <div className="score-big">
                <span className="eyebrow">FINAL SCORE</span>
                <strong data-testid="result-score">{summary.score.toLocaleString()}</strong>
              </div>
              <div className="percentile-pill">
                <span className="eyebrow">CALIBRATED BOOTH STANDING</span>
                <strong>TOP {summary.topPercent.toFixed(1)}%</strong>
                <small>
                  Monte-Carlo calibrated ({BALANCE_PROFILE.calibration_meta.total_simulated_runs.toLocaleString()} runs)
                </small>
              </div>
            </div>

            <div className="scorecard-metrics">
              <div className="metric-box">
                <span>MEAN REACTION</span>
                <strong>{Math.round(summary.meanReactionMs)} ms</strong>
                <small>Fastest {summary.fastestReactionMs} ms</small>
              </div>
              <div className="metric-box">
                <span>FLICK ACCURACY</span>
                <strong>{summary.accuracyPct.toFixed(1)}%</strong>
                <small>
                  {summary.hits} / {summary.shots} shots
                </small>
              </div>
              <div className="metric-box">
                <span>PEAK COMBO</span>
                <strong>{summary.peakCombo}x</strong>
                <small>{summary.surgesTriggered} Sky Surges</small>
              </div>
              <div className="metric-box">
                <span>DISCIPLINE</span>
                <strong>{summary.disciplinePct.toFixed(0)}%</strong>
                <small>
                  {summary.decoysDodged} dodged · {summary.decoysHit} breached
                </small>
              </div>
              <div className="metric-box">
                <span>CLUTCH POINTS</span>
                <strong className="accent-amber">{summary.clutchPoints.toLocaleString()}</strong>
                <small>Final 10s sprint</small>
              </div>
            </div>

            <div className="callsign-panel">
              {submittedRank === null ? (
                <form className="callsign-form" onSubmit={handleCallsignSubmit}>
                  <div className="callsign-copy">
                    <strong>POST TO LIVE BOOTH WALL</strong>
                    <span>Enter a 3-letter arcade callsign to trigger Spectator Board sync</span>
                  </div>
                  <div className="callsign-inputs">
                    <input
                      type="text"
                      maxLength={3}
                      value={callsign}
                      onChange={(e) => {
                        setCallsign(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''));
                        setIdleCountdownSec(AUTO_ATTRACT_IDLE_SEC);
                      }}
                      placeholder="C9X"
                      aria-label="3-letter arcade callsign"
                      data-testid="callsign-input"
                      autoFocus
                    />
                    <button
                      type="submit"
                      className="btn-primary"
                      disabled={callsign.trim().length === 0}
                      data-testid="btn-submit-score"
                    >
                      LOCK IN TAG
                    </button>
                  </div>
                </form>
              ) : (
                <div className="submitted-banner" data-testid="submitted-banner">
                  <span>
                    LOCKED ONTO LOCAL BOOTH WALL AS <strong>{submittedTag}</strong> — CURRENT RANK{' '}
                    <strong>#{submittedRank}</strong>
                  </span>
                  <span className="accent-mint">SYNCED TO SPECTATOR BOARD</span>
                </div>
              )}
            </div>

            <div className="result-actions">
              <button
                type="button"
                className="btn-hero compact"
                onClick={handleStartRun}
                data-testid="btn-play-again"
              >
                PLAY AGAIN (INSTANT RESET)
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={handleReturnToTitle}
                data-testid="btn-back-title"
              >
                NEXT PLAYER / ATTRACT
              </button>
              {autoAttractEnabled && (
                <span className="idle-badge">Auto-Attract in {idleCountdownSec}s</span>
              )}
            </div>
          </div>
        </main>
      )}

      <StaffDrawer
        open={staffOpen}
        onClose={() => setStaffOpen(false)}
        entries={entries}
        totalRunsToday={totalRunsToday}
        autoAttractEnabled={autoAttractEnabled}
        onToggleAutoAttract={setAutoAttractEnabled}
        onResetSession={(reseed) => {
          const next = boothSync.clearSession(reseed);
          setEntries(next);
          setTotalRunsToday(next.length);
        }}
      />
    </div>
  );
};
