import React, { useEffect, useRef, useState } from 'react';
import { downloadBoothCsv, downloadBoothJson } from '../engine/leaderboard';
import type { LeaderboardEntry } from '../types/game';

interface StaffDrawerProps {
  open: boolean;
  onClose: () => void;
  entries: LeaderboardEntry[];
  totalRunsToday: number;
  autoAttractEnabled: boolean;
  onToggleAutoAttract: (enabled: boolean) => void;
  onResetSession: (reseed: boolean) => void;
}

const STAFF_PIN = '0909';

export const StaffDrawer: React.FC<StaffDrawerProps> = ({
  open,
  onClose,
  entries,
  totalRunsToday,
  autoAttractEnabled,
  onToggleAutoAttract,
  onResetSession,
}) => {
  const [pinInput, setPinInput] = useState('');
  const [pinUnlocked, setPinUnlocked] = useState(false);
  const [pinError, setPinError] = useState('');
  const [holdProgress, setHoldProgress] = useState(0);
  const [statusNotice, setStatusNotice] = useState('');
  const holdTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) {
      setPinInput('');
      setPinError('');
      setHoldProgress(0);
      setStatusNotice('');
      if (holdTimerRef.current !== null) {
        window.clearInterval(holdTimerRef.current);
        holdTimerRef.current = null;
      }
    }
  }, [open]);

  if (!open) return null;

  const handlePinSubmit = (ev: React.FormEvent) => {
    ev.preventDefault();
    if (pinInput.trim() === STAFF_PIN) {
      setPinUnlocked(true);
      setPinError('');
      setStatusNotice('Booth Staff controls unlocked.');
    } else {
      setPinError('Invalid PIN. Default expo staff PIN: 0909');
    }
  };

  const startHoldClear = () => {
    if (holdTimerRef.current !== null) return;
    const started = Date.now();
    holdTimerRef.current = window.setInterval(() => {
      const elapsed = Date.now() - started;
      const pct = Math.min(100, (elapsed / 1800) * 100);
      setHoldProgress(pct);
      if (pct >= 100) {
        if (holdTimerRef.current !== null) {
          window.clearInterval(holdTimerRef.current);
          holdTimerRef.current = null;
        }
        onResetSession(false);
        setHoldProgress(0);
        setStatusNotice('Cleared all booth leaderboard entries and synced Spectator Board.');
      }
    }, 30);
  };

  const cancelHoldClear = () => {
    if (holdTimerRef.current !== null) {
      window.clearInterval(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    setHoldProgress(0);
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Booth Staff Controls">
      <div className="staff-drawer">
        <div className="staff-header">
          <div>
            <span className="eyebrow">OFFLINE BOOTH OPERATIONS</span>
            <h2>Staff Control Deck</h2>
          </div>
          <button type="button" className="btn-ghost" onClick={onClose}>
            CLOSE
          </button>
        </div>

        <div className="staff-stats-grid">
          <div className="mini-stat">
            <span>RANKED ENTRIES</span>
            <strong>{entries.length}</strong>
          </div>
          <div className="mini-stat">
            <span>RUNS TODAY</span>
            <strong>{totalRunsToday}</strong>
          </div>
          <div className="mini-stat">
            <span>SYNC LINK</span>
            <strong className="accent-mint">LOCAL ZERO-WI-FI</strong>
          </div>
        </div>

        <div className="staff-section">
          <h3>Kiosk Automation</h3>
          <label className="toggle-row">
            <input
              type="checkbox"
              checked={autoAttractEnabled}
              onChange={(e) => onToggleAutoAttract(e.target.checked)}
            />
            <span>Auto-return to Attract Mode after 25s idle on Scorecard</span>
          </label>
        </div>

        <div className="staff-section">
          <h3>Offline Export (PyCharm Verifier Compatible)</h3>
          <p className="muted-copy">
            Export signed JSON or CSV logs for end-of-day integrity audits with{' '}
            <code>python -m tools.leaderboard_verifier</code>.
          </p>
          <div className="staff-btn-row">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                downloadBoothJson(entries);
                setStatusNotice('Downloaded signed JSON leaderboard export.');
              }}
            >
              EXPORT JSON
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                downloadBoothCsv(entries);
                setStatusNotice('Downloaded booth CSV standings.');
              }}
            >
              EXPORT CSV
            </button>
          </div>
        </div>

        <div className="staff-section danger-zone">
          <h3>Protected Session Reset</h3>
          {!pinUnlocked ? (
            <form className="pin-form" onSubmit={handlePinSubmit}>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                placeholder="Staff PIN (0909)"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                aria-label="Booth Staff PIN"
              />
              <button type="submit" className="btn-primary">
                UNLOCK
              </button>
            </form>
          ) : (
            <div className="staff-reset-controls">
              <button
                type="button"
                className="btn-danger hold-btn"
                onPointerDown={startHoldClear}
                onPointerUp={cancelHoldClear}
                onPointerLeave={cancelHoldClear}
              >
                <span className="hold-fill" style={{ width: `${holdProgress}%` }} />
                <span className="hold-label">
                  {holdProgress > 0
                    ? `HOLDING TO CLEAR... ${Math.round(holdProgress)}%`
                    : 'HOLD 2s TO CLEAR WALL'}
                </span>
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  onResetSession(true);
                  setStatusNotice('Restored Cloud9 demo booth benchmark wall.');
                }}
              >
                RESTORE DEMO BENCHMARKS
              </button>
            </div>
          )}
          {pinError && <p className="error-note">{pinError}</p>}
        </div>

        {statusNotice && <div className="status-banner">{statusNotice}</div>}
      </div>
    </div>
  );
};
