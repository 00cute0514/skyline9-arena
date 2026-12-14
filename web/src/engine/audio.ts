/**
 * 100% original procedural Web Audio API synthesizer for SKYLINE9.
 * Zero external audio files, zero copyright risk, zero memory leaks.
 */

const PENTATONIC_RATIOS = [1.0, 1.125, 1.25, 1.5, 1.667, 2.0, 2.25, 2.5];

class SynthAudioEngine {
  private ctx: AudioContext | null = null;
  private muted = false;

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(value: boolean): void {
    this.muted = value;
  }

  public unlock(): void {
    this.ensureContext();
  }

  private playTone(
    freq: number,
    durationSec: number,
    type: OscillatorType,
    volume: number,
    endFreq?: number,
    delaySec = 0,
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + durationSec);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  public playFlickHit(combo: number, perfect: boolean, overclock: boolean): void {
    const step = PENTATONIC_RATIOS[Math.min(combo, 24) % PENTATONIC_RATIOS.length];
    const octaveBoost = combo >= 16 ? 1.25 : 1.0;
    const base = (overclock ? 520 : 410) * step * octaveBoost;

    this.playTone(base, 0.085, 'triangle', 0.14, base * 1.12);
    this.playTone(135, 0.06, 'sine', 0.12, 62);
    if (perfect) {
      this.playTone(base * 1.5, 0.13, 'sine', 0.09, base * 1.55, 0.02);
    }
  }

  public playMiss(): void {
    this.playTone(180, 0.08, 'sawtooth', 0.06, 95);
  }

  public playDecoyHit(): void {
    this.playTone(190, 0.19, 'sawtooth', 0.16, 110);
    this.playTone(142, 0.22, 'square', 0.1, 88, 0.03);
  }

  public playDecoyDodge(): void {
    this.playTone(640, 0.07, 'sine', 0.055, 860);
  }

  public playTrackTick(progress: number): void {
    const freq = 360 + progress * 460;
    this.playTone(freq, 0.045, 'sine', 0.065, freq * 1.06);
  }

  public playTrackComplete(): void {
    this.playTone(523.25, 0.11, 'triangle', 0.13, 523.25, 0);
    this.playTone(659.25, 0.12, 'triangle', 0.13, 659.25, 0.045);
    this.playTone(1046.5, 0.18, 'sine', 0.12, 1080, 0.09);
  }

  public playSurgeActivate(): void {
    this.playTone(260, 0.28, 'sawtooth', 0.11, 980);
    this.playTone(520, 0.34, 'triangle', 0.11, 1320, 0.04);
  }

  public playPhaseShift(isClutch: boolean): void {
    if (isClutch) {
      this.playTone(440, 0.14, 'sawtooth', 0.12, 660, 0);
      this.playTone(660, 0.18, 'sawtooth', 0.13, 880, 0.11);
      this.playTone(880, 0.26, 'triangle', 0.14, 1175, 0.22);
    } else {
      this.playTone(392, 0.12, 'triangle', 0.09, 523.25, 0);
      this.playTone(587.33, 0.16, 'sine', 0.08, 783.99, 0.07);
    }
  }

  public playCountdownTick(finalSeconds: boolean): void {
    this.playTone(finalSeconds ? 880 : 587, 0.06, 'sine', finalSeconds ? 0.1 : 0.06);
  }

  public playRunComplete(highRank: boolean): void {
    const notes = highRank ? [523.25, 659.25, 783.99, 1046.5] : [440, 554.37, 659.25];
    notes.forEach((freq, idx) => {
      this.playTone(freq, 0.22, 'triangle', 0.12, freq * 1.01, idx * 0.075);
    });
  }

  public playRankUp(): void {
    this.playTone(587.33, 0.1, 'triangle', 0.11, 587.33, 0);
    this.playTone(880, 0.14, 'triangle', 0.12, 880, 0.06);
    this.playTone(1174.66, 0.24, 'sine', 0.12, 1200, 0.12);
  }
}

export const synthAudio = new SynthAudioEngine();
