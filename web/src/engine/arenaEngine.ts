import { synthAudio } from './audio';
import {
  BALANCE_PROFILE,
  classifyPlayerArchetype,
  estimateTopPercentile,
  getGradeForScore,
  getPhaseAtTime,
} from './balance';
import type {
  ActiveTargetSnapshot,
  LiveHudState,
  RunSummary,
  TargetKind,
} from '../types/game';

interface ArenaTarget {
  id: number;
  kind: TargetKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  spawnedAtMs: number;
  lifetimeMs: number;
  trackHoldMs: number;
  trackRequiredMs: number;
  lastTrackTickMs: number;
  isTracked: boolean;
  trail: Array<{ x: number; y: number }>;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  lifeMs: number;
  maxLifeMs: number;
}

interface Shockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  lifeMs: number;
  maxLifeMs: number;
}

interface FloatingText {
  x: number;
  y: number;
  vy: number;
  text: string;
  subtext?: string;
  color: string;
  lifeMs: number;
  maxLifeMs: number;
}

interface EngineCallbacks {
  onHudUpdate: (hud: LiveHudState) => void;
  onRunComplete: (summary: RunSummary) => void;
  onPhaseBanner?: (name: string, tagline: string, isClutch: boolean) => void;
}

declare global {
  interface Window {
    __SKYLINE9_DEBUG__?: {
      getMode: () => 'attract' | 'playing' | 'ended';
      getState: () => LiveHudState;
      getActiveTargets: () => Array<
        ActiveTargetSnapshot & { clientX: number; clientY: number }
      >;
      getRunDurationSec: () => number;
    };
  }
}

export class ArenaEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private callbacks: EngineCallbacks;

  private mode: 'attract' | 'playing' | 'ended' = 'attract';
  private rafId: number | null = null;
  private lastFrameTs = 0;

  private width = 1280;
  private height = 720;
  private dpr = 1;

  private elapsedMs = 0;
  private nextSpawnAtMs = 350;
  private targetIdSeq = 1;
  private hitstopMs = 0;
  private shakeIntensity = 0;
  private screenFlashAlpha = 0;
  private screenFlashColor = '#00AEEF';

  private targets: ArenaTarget[] = [];
  private particles: Particle[] = [];
  private shockwaves: Shockwave[] = [];
  private floatingTexts: FloatingText[] = [];

  private mouseX = 640;
  private mouseY = 360;
  private mouseInside = false;
  private crosshairRecoil = 0;

  // Attract-mode autonomous demo reticle
  private attractReticleX = 640;
  private attractReticleY = 360;
  private attractNextShotMs = 500;

  // Run telemetry
  private score = 0;
  private combo = 0;
  private peakCombo = 0;
  private surgeCharge = 0;
  private surgeRemainingMs = 0;
  private surgesTriggered = 0;
  private shots = 0;
  private hits = 0;
  private decoysDodged = 0;
  private decoysHit = 0;
  private tracksCompleted = 0;
  private reactionTimes: number[] = [];
  private currentPhaseId = 'warmup';
  private lastCountdownSec = 11;
  private lastHudPushTs = 0;
  private lastCallout = 'ACQUIRE SKY NODES';
  private phaseScores = {
    warmup: 0,
    discipline: 0,
    track: 0,
    clutch: 0,
  };
  private customDurationSec: number | null = null;

  private readonly boundResize: () => void;
  private readonly boundPointerMove: (ev: PointerEvent) => void;
  private readonly boundPointerDown: (ev: PointerEvent) => void;
  private readonly boundPointerLeave: () => void;
  private readonly boundContextMenu: (ev: MouseEvent) => void;
  private readonly boundKeyDown: (ev: KeyboardEvent) => void;

  constructor(canvas: HTMLCanvasElement, callbacks: EngineCallbacks) {
    this.canvas = canvas;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Canvas 2D context unavailable.');
    }
    this.ctx = context;
    this.callbacks = callbacks;

    this.boundResize = () => this.resize();
    this.boundPointerMove = (ev) => this.handlePointerMove(ev);
    this.boundPointerDown = (ev) => this.handlePointerDown(ev);
    this.boundPointerLeave = () => {
      this.mouseInside = false;
    };
    this.boundContextMenu = (ev) => {
      if (this.mode === 'playing') {
        ev.preventDefault();
        this.tryActivateSurge();
      }
    };
    this.boundKeyDown = (ev) => {
      if (this.mode === 'playing' && (ev.code === 'Space' || ev.code === 'KeyE')) {
        ev.preventDefault();
        this.tryActivateSurge();
      }
    };

    window.addEventListener('resize', this.boundResize);
    this.canvas.addEventListener('pointermove', this.boundPointerMove);
    this.canvas.addEventListener('pointerdown', this.boundPointerDown);
    this.canvas.addEventListener('pointerleave', this.boundPointerLeave);
    this.canvas.addEventListener('contextmenu', this.boundContextMenu);
    window.addEventListener('keydown', this.boundKeyDown);

    this.resize();
    this.registerDebugHook();
    this.startAttractMode();
    this.lastFrameTs = performance.now();
    this.rafId = requestAnimationFrame((ts) => this.tick(ts));
  }

  private registerDebugHook(): void {
    window.__SKYLINE9_DEBUG__ = {
      getMode: () => this.mode,
      getState: () => this.buildHudState(),
      getRunDurationSec: () => this.getRunDurationSec(),
      getActiveTargets: () => {
        const rect = this.canvas.getBoundingClientRect();
        return this.targets.map((t) => ({
          id: t.id,
          kind: t.kind,
          x: t.x,
          y: t.y,
          radius: t.radius,
          progress: Math.min(1, (this.elapsedMs - t.spawnedAtMs) / t.lifetimeMs),
          trackProgress:
            t.kind === 'track' ? Math.min(1, t.trackHoldMs / t.trackRequiredMs) : 0,
          clientX: rect.left + t.x,
          clientY: rect.top + t.y,
        }));
      },
    };
  }

  public getRunDurationSec(): number {
    return this.customDurationSec ?? BALANCE_PROFILE.run_duration_sec;
  }

  public resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.width = Math.max(320, Math.floor(rect.width || window.innerWidth));
    this.height = Math.max(240, Math.floor(rect.height || window.innerHeight));
    this.dpr = Math.min(2, window.devicePixelRatio || 1);

    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    if (!this.mouseInside) {
      this.mouseX = this.width * 0.5;
      this.mouseY = this.height * 0.5;
    }
  }

  public startAttractMode(): void {
    this.clearArenaEntities();
    this.mode = 'attract';
    this.elapsedMs = 0;
    this.nextSpawnAtMs = 200;
    this.attractReticleX = this.width * 0.5;
    this.attractReticleY = this.height * 0.5;
    this.attractNextShotMs = 550;
  }

  public startRun(customDurationSec?: number): void {
    synthAudio.unlock();
    this.clearArenaEntities();

    this.customDurationSec =
      customDurationSec && customDurationSec >= 8 && customDurationSec <= 120
        ? customDurationSec
        : null;

    this.mode = 'playing';
    this.elapsedMs = 0;
    this.nextSpawnAtMs = 220;
    this.hitstopMs = 0;
    this.shakeIntensity = 0;
    this.screenFlashAlpha = 0;

    this.score = 0;
    this.combo = 0;
    this.peakCombo = 0;
    this.surgeCharge = 0;
    this.surgeRemainingMs = 0;
    this.surgesTriggered = 0;
    this.shots = 0;
    this.hits = 0;
    this.decoysDodged = 0;
    this.decoysHit = 0;
    this.tracksCompleted = 0;
    this.reactionTimes = [];
    this.currentPhaseId = BALANCE_PROFILE.phases[0].phase_id;
    this.lastCountdownSec = 11;
    this.lastCallout = BALANCE_PROFILE.phases[0].tagline.toUpperCase();
    this.phaseScores = { warmup: 0, discipline: 0, track: 0, clutch: 0 };

    const firstPhase = BALANCE_PROFILE.phases[0];
    this.callbacks.onPhaseBanner?.(firstPhase.name, firstPhase.tagline, false);
    this.spawnTargetForPhase(firstPhase, 'flick');
    this.pushHudState(true);
  }

  public tryActivateSurge(): boolean {
    if (this.mode !== 'playing') return false;
    if (this.surgeCharge < 100 || this.surgeRemainingMs > 0) return false;

    this.surgeCharge = 0;
    this.surgeRemainingMs = BALANCE_PROFILE.surge_duration_sec * 1000;
    this.surgesTriggered += 1;
    this.screenFlashColor = '#00AEEF';
    this.screenFlashAlpha = 0.24;
    this.shakeIntensity = Math.max(this.shakeIntensity, 4.5);
    this.lastCallout = 'SKY SURGE ACTIVE — 1.4x SCORE';
    synthAudio.playSurgeActivate();

    this.floatingTexts.push({
      x: this.width * 0.5,
      y: this.height * 0.24,
      vy: -24,
      text: 'SKY SURGE OVERDRIVE',
      subtext: '1.4x MULTIPLIER',
      color: '#38D6FF',
      lifeMs: 0,
      maxLifeMs: 950,
    });
    this.pushHudState(true);
    return true;
  }

  public destroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.boundResize);
    this.canvas.removeEventListener('pointermove', this.boundPointerMove);
    this.canvas.removeEventListener('pointerdown', this.boundPointerDown);
    this.canvas.removeEventListener('pointerleave', this.boundPointerLeave);
    this.canvas.removeEventListener('contextmenu', this.boundContextMenu);
    window.removeEventListener('keydown', this.boundKeyDown);
    this.clearArenaEntities();
    delete window.__SKYLINE9_DEBUG__;
  }

  private clearArenaEntities(): void {
    this.targets = [];
    this.particles = [];
    this.shockwaves = [];
    this.floatingTexts = [];
  }

  private handlePointerMove(ev: PointerEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    this.mouseX = ev.clientX - rect.left;
    this.mouseY = ev.clientY - rect.top;
    this.mouseInside = true;
  }

  private handlePointerDown(ev: PointerEvent): void {
    if (this.mode !== 'playing') return;
    if (ev.button === 2) {
      this.tryActivateSurge();
      return;
    }
    if (ev.button !== 0) return;

    synthAudio.unlock();
    const rect = this.canvas.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    this.mouseX = x;
    this.mouseY = y;
    this.mouseInside = true;
    this.crosshairRecoil = 9;

    this.processShot(x, y);
  }

  private getSafePlayRect(): { minX: number; maxX: number; minY: number; maxY: number } {
    const padX = Math.max(76, this.width * 0.08);
    const padTop = Math.max(108, this.height * 0.14);
    const padBottom = Math.max(82, this.height * 0.12);
    return {
      minX: padX,
      maxX: Math.max(padX + 120, this.width - padX),
      minY: padTop,
      maxY: Math.max(padTop + 120, this.height - padBottom),
    };
  }

  private addScore(points: number, phaseId: string): void {
    const rounded = Math.round(points);
    this.score = Math.max(0, this.score + rounded);
    if (rounded > 0) {
      if (phaseId === 'warmup') this.phaseScores.warmup += rounded;
      else if (phaseId === 'discipline') this.phaseScores.discipline += rounded;
      else if (phaseId === 'track') this.phaseScores.track += rounded;
      else this.phaseScores.clutch += rounded;
    }
  }

  private processShot(x: number, y: number): void {
    // Check targets top-most first
    let hitIndex = -1;
    let hitDist = Number.POSITIVE_INFINITY;

    for (let i = this.targets.length - 1; i >= 0; i -= 1) {
      const t = this.targets[i];
      if (t.kind === 'track') continue; // Track orbs are locked by continuous hover/hold
      const dist = Math.hypot(x - t.x, y - t.y);
      const hitRadius = t.radius * 1.12;
      if (dist <= hitRadius && dist < hitDist) {
        hitIndex = i;
        hitDist = dist;
      }
    }

    const scoring = BALANCE_PROFILE.scoring;
    const mappedElapsedSec = this.getMappedPhaseElapsedSec();
    const phase = getPhaseAtTime(mappedElapsedSec);
    const surgeMult = this.surgeRemainingMs > 0 ? scoring.surge_multiplier : 1.0;

    if (hitIndex === -1) {
      // Clicking on a track orb gives a friendly lock pulse instead of a miss penalty
      const clickedTrack = this.targets.find(
        (t) => t.kind === 'track' && Math.hypot(x - t.x, y - t.y) <= t.radius * 1.35,
      );
      if (clickedTrack) {
        this.spawnBurst(x, y, '#38D6FF', 6);
        return;
      }

      this.shots += 1;
      this.combo = 0;
      this.lastCallout = 'MISS — COMBO RESET';
      synthAudio.playMiss();
      this.spawnBurst(x, y, '#64748B', 5);
      this.pushHudState(true);
      return;
    }

    const target = this.targets[hitIndex];
    this.targets.splice(hitIndex, 1);
    this.shots += 1;

    if (target.kind === 'decoy') {
      this.decoysHit += 1;
      this.combo = 0;
      this.score = Math.max(0, this.score - scoring.decoy_penalty);
      this.shakeIntensity = 7;
      this.screenFlashColor = '#FF3B5C';
      this.screenFlashAlpha = 0.25;
      this.lastCallout = 'SIGNAL BREACH — HOLD FIRE ON CRIMSON';
      synthAudio.playDecoyHit();
      this.spawnBurst(target.x, target.y, '#FF3B5C', 22);
      this.shockwaves.push({
        x: target.x,
        y: target.y,
        radius: target.radius * 0.5,
        maxRadius: target.radius * 2.5,
        color: '#FF3B5C',
        lifeMs: 0,
        maxLifeMs: 300,
      });
      this.floatingTexts.push({
        x: target.x,
        y: target.y - 10,
        vy: -36,
        text: `BREACH -${scoring.decoy_penalty}`,
        subtext: 'HOLD FIRE',
        color: '#FF3B5C',
        lifeMs: 0,
        maxLifeMs: 750,
      });
      this.pushHudState(true);
      return;
    }

    // Valid hit on flick or overclock node
    const reactionMs = Math.max(95, this.elapsedMs - target.spawnedAtMs);
    this.hits += 1;
    this.reactionTimes.push(reactionMs);
    this.combo += 1;
    this.peakCombo = Math.max(this.peakCombo, this.combo);

    const comboMult = Math.min(phase.combo_cap, 1.0 + this.combo * 0.1);
    const isBullseye = hitDist <= target.radius * scoring.bullseye_ratio;
    const isPerfect = reactionMs <= scoring.perfect_reaction_ms;
    const isGreat = !isPerfect && reactionMs <= scoring.great_reaction_ms;

    let basePts = scoring.base_flick_points;
    let label = 'HIT';
    if (isPerfect) {
      basePts += scoring.perfect_bonus;
      label = 'PERFECT';
    } else if (isGreat) {
      basePts += scoring.great_bonus;
      label = 'GREAT';
    }
    if (isBullseye) {
      basePts += scoring.bullseye_bonus;
    }

    const ocMult = target.kind === 'overclock' ? scoring.overclock_multiplier : 1.0;
    const gained = Math.round(basePts * comboMult * ocMult * surgeMult);
    this.addScore(gained, phase.phase_id);

    this.surgeCharge = Math.min(100, this.surgeCharge + BALANCE_PROFILE.surge_charge_per_hit);
    if (this.surgeCharge >= 100 && this.surgeRemainingMs <= 0) {
      this.lastCallout = 'SKY SURGE READY — PRESS SPACE OR RIGHT-CLICK';
    } else {
      this.lastCallout = `${label}${isBullseye ? ' BULLSEYE' : ''} · ${Math.round(reactionMs)}ms`;
    }

    const accent = target.kind === 'overclock' ? '#FFB020' : isPerfect ? '#22E58A' : '#00AEEF';
    this.hitstopMs = target.kind === 'overclock' ? 18 : 12;
    this.shakeIntensity = Math.max(this.shakeIntensity, target.kind === 'overclock' ? 4.2 : 2.6);
    synthAudio.playFlickHit(this.combo, isPerfect || isBullseye, target.kind === 'overclock');

    this.spawnBurst(target.x, target.y, accent, target.kind === 'overclock' ? 24 : 16);
    this.shockwaves.push({
      x: target.x,
      y: target.y,
      radius: target.radius * 0.4,
      maxRadius: target.radius * 2.2,
      color: accent,
      lifeMs: 0,
      maxLifeMs: 260,
    });
    this.floatingTexts.push({
      x: target.x,
      y: target.y - 8,
      vy: -42,
      text: `${label} +${gained}`,
      subtext: `${Math.round(reactionMs)}ms${isBullseye ? ' · CENTER' : ''}`,
      color: accent,
      lifeMs: 0,
      maxLifeMs: 680,
    });

    this.pushHudState(true);
  }

  private getMappedPhaseElapsedSec(): number {
    const duration = this.getRunDurationSec();
    const ratio = Math.min(0.9999, Math.max(0, this.elapsedMs / (duration * 1000)));
    return ratio * BALANCE_PROFILE.run_duration_sec;
  }

  private spawnTargetForPhase(
    phase: ReturnType<typeof getPhaseAtTime>,
    forcedKind?: TargetKind,
  ): void {
    const safe = this.getSafePlayRect();
    let kind: TargetKind = forcedKind ?? 'flick';

    if (!forcedKind) {
      const activeTracks = this.targets.filter((t) => t.kind === 'track').length;
      const roll = Math.random();
      if (roll < phase.decoy_chance) {
        kind = 'decoy';
      } else if (roll < phase.decoy_chance + phase.track_chance && activeTracks === 0) {
        kind = 'track';
      } else if (roll < phase.decoy_chance + phase.track_chance + phase.overclock_chance) {
        kind = 'overclock';
      } else {
        kind = 'flick';
      }
    }

    const radius =
      kind === 'track'
        ? phase.target_radius_px + 7
        : kind === 'overclock'
          ? Math.max(26, phase.target_radius_px - 2)
          : phase.target_radius_px;

    let spawnX = (safe.minX + safe.maxX) * 0.5;
    let spawnY = (safe.minY + safe.maxY) * 0.5;

    for (let attempt = 0; attempt < 18; attempt += 1) {
      const cx = safe.minX + Math.random() * (safe.maxX - safe.minX);
      const cy = safe.minY + Math.random() * (safe.maxY - safe.minY);
      const overlaps = this.targets.some(
        (existing) => Math.hypot(existing.x - cx, existing.y - cy) < existing.radius + radius + 34,
      );
      if (!overlaps) {
        spawnX = cx;
        spawnY = cy;
        break;
      }
    }

    const angle = Math.random() * Math.PI * 2;
    const trackSpeed = kind === 'track' ? 165 : 0;

    this.targets.push({
      id: this.targetIdSeq++,
      kind,
      x: spawnX,
      y: spawnY,
      vx: Math.cos(angle) * trackSpeed,
      vy: Math.sin(angle) * trackSpeed,
      radius,
      spawnedAtMs: this.elapsedMs,
      lifetimeMs: kind === 'track' ? 3200 : kind === 'decoy' ? 1280 : phase.target_lifetime_ms,
      trackHoldMs: 0,
      trackRequiredMs: 1150,
      lastTrackTickMs: 0,
      isTracked: false,
      trail: [],
    });
  }

  private spawnBurst(x: number, y: number, color: string, count: number): void {
    for (let i = 0; i < count; i += 1) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
      const speed = 90 + Math.random() * 240;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 2.2 + Math.random() * 3.4,
        color,
        alpha: 1,
        lifeMs: 0,
        maxLifeMs: 280 + Math.random() * 260,
      });
    }
    if (this.particles.length > 260) {
      this.particles.splice(0, this.particles.length - 260);
    }
  }

  private tick(nowTs: number): void {
    const rawDt = nowTs - this.lastFrameTs;
    this.lastFrameTs = nowTs;
    const dtMs = Math.min(50, Math.max(0, rawDt));

    if (this.hitstopMs > 0) {
      this.hitstopMs = Math.max(0, this.hitstopMs - dtMs);
    } else if (this.mode === 'attract') {
      this.updateAttract(dtMs);
    } else if (this.mode === 'playing') {
      this.updatePlaying(dtMs, nowTs);
    }

    this.updateVisualFx(dtMs);
    this.render();

    this.rafId = requestAnimationFrame((ts) => this.tick(ts));
  }

  private updateAttract(dtMs: number): void {
    this.elapsedMs += dtMs;
    const warmup = BALANCE_PROFILE.phases[0];

    if (this.elapsedMs >= this.nextSpawnAtMs && this.targets.length < 4) {
      const kind: TargetKind =
        Math.random() < 0.22 ? 'overclock' : Math.random() < 0.18 ? 'decoy' : 'flick';
      this.spawnTargetForPhase(warmup, kind);
      this.nextSpawnAtMs = this.elapsedMs + 680;
    }

    // Expire old targets cleanly
    this.targets = this.targets.filter((t) => this.elapsedMs - t.spawnedAtMs < t.lifetimeMs);

    // Move demo reticle smoothly toward earliest non-decoy target
    const aimTarget = this.targets.find((t) => t.kind !== 'decoy');
    if (aimTarget) {
      const lerp = 1 - Math.exp(-dtMs * 0.011);
      this.attractReticleX += (aimTarget.x - this.attractReticleX) * lerp;
      this.attractReticleY += (aimTarget.y - this.attractReticleY) * lerp;

      const dist = Math.hypot(aimTarget.x - this.attractReticleX, aimTarget.y - this.attractReticleY);
      if (dist < 14 && this.elapsedMs >= this.attractNextShotMs) {
        this.attractNextShotMs = this.elapsedMs + 420;
        const accent = aimTarget.kind === 'overclock' ? '#FFB020' : '#00AEEF';
        this.spawnBurst(aimTarget.x, aimTarget.y, accent, 16);
        this.shockwaves.push({
          x: aimTarget.x,
          y: aimTarget.y,
          radius: aimTarget.radius * 0.4,
          maxRadius: aimTarget.radius * 2.1,
          color: accent,
          lifeMs: 0,
          maxLifeMs: 260,
        });
        this.targets = this.targets.filter((t) => t.id !== aimTarget.id);
      }
    }
  }

  private updatePlaying(dtMs: number, nowTs: number): void {
    const durationMs = this.getRunDurationSec() * 1000;
    this.elapsedMs += dtMs;

    if (this.surgeRemainingMs > 0) {
      this.surgeRemainingMs = Math.max(0, this.surgeRemainingMs - dtMs);
    }

    const mappedSec = this.getMappedPhaseElapsedSec();
    const phase = getPhaseAtTime(mappedSec);

    if (phase.phase_id !== this.currentPhaseId) {
      this.currentPhaseId = phase.phase_id;
      const isClutch = phase.phase_id === 'clutch';
      this.lastCallout = `${phase.name} — ${phase.tagline.toUpperCase()}`;
      this.screenFlashColor = isClutch ? '#FFB020' : '#00AEEF';
      this.screenFlashAlpha = isClutch ? 0.24 : 0.14;
      synthAudio.playPhaseShift(isClutch);
      this.callbacks.onPhaseBanner?.(phase.name, phase.tagline, isClutch);

      if (isClutch && this.surgeCharge >= 100 && this.surgeRemainingMs <= 0) {
        this.tryActivateSurge();
      }
    }

    const remainingSec = Math.max(0, (durationMs - this.elapsedMs) / 1000);
    const wholeRemaining = Math.ceil(remainingSec);
    if (wholeRemaining <= 5 && wholeRemaining >= 1 && wholeRemaining < this.lastCountdownSec) {
      this.lastCountdownSec = wholeRemaining;
      synthAudio.playCountdownTick(wholeRemaining <= 3);
    }

    if (this.elapsedMs >= durationMs) {
      this.finishRun();
      return;
    }

    if (this.elapsedMs >= this.nextSpawnAtMs && this.targets.length < phase.max_concurrent) {
      this.spawnTargetForPhase(phase);
      const jitter = 0.92 + Math.random() * 0.16;
      this.nextSpawnAtMs = this.elapsedMs + phase.spawn_interval_ms * jitter;
    }

    const safe = this.getSafePlayRect();
    const scoring = BALANCE_PROFILE.scoring;
    const surgeMult = this.surgeRemainingMs > 0 ? scoring.surge_multiplier : 1.0;

    const survivors: ArenaTarget[] = [];
    for (const target of this.targets) {
      const ageMs = this.elapsedMs - target.spawnedAtMs;

      if (target.kind === 'track') {
        target.x += target.vx * (dtMs / 1000);
        target.y += target.vy * (dtMs / 1000);

        if (target.x < safe.minX + target.radius || target.x > safe.maxX - target.radius) {
          target.vx *= -1;
          target.x = Math.max(safe.minX + target.radius, Math.min(safe.maxX - target.radius, target.x));
        }
        if (target.y < safe.minY + target.radius || target.y > safe.maxY - target.radius) {
          target.vy *= -1;
          target.y = Math.max(safe.minY + target.radius, Math.min(safe.maxY - target.radius, target.y));
        }

        target.trail.push({ x: target.x, y: target.y });
        if (target.trail.length > 14) target.trail.shift();

        const dist = Math.hypot(this.mouseX - target.x, this.mouseY - target.y);
        target.isTracked = this.mouseInside && dist <= target.radius * 1.32;

        if (target.isTracked) {
          target.trackHoldMs += dtMs;
          if (target.trackHoldMs - target.lastTrackTickMs >= 160) {
            target.lastTrackTickMs = target.trackHoldMs;
            const comboMult = Math.min(phase.combo_cap, 1.0 + this.combo * 0.1);
            const tickScore = Math.round(scoring.track_tick_points * comboMult * surgeMult);
            this.addScore(tickScore, phase.phase_id);
            this.surgeCharge = Math.min(100, this.surgeCharge + 2.4);
            synthAudio.playTrackTick(target.trackHoldMs / target.trackRequiredMs);
            this.spawnBurst(target.x, target.y, '#38D6FF', 4);
          }
          if (target.trackHoldMs >= target.trackRequiredMs) {
            this.tracksCompleted += 1;
            this.combo += 1;
            this.peakCombo = Math.max(this.peakCombo, this.combo);
            const comboMult = Math.min(phase.combo_cap, 1.0 + this.combo * 0.1);
            const bonus = Math.round(scoring.track_complete_bonus * comboMult * surgeMult);
            this.addScore(bonus, phase.phase_id);
            this.surgeCharge = Math.min(100, this.surgeCharge + BALANCE_PROFILE.surge_charge_per_hit * 1.4);
            this.lastCallout = `TRACK LOCK COMPLETE +${bonus}`;
            synthAudio.playTrackComplete();
            this.spawnBurst(target.x, target.y, '#22E58A', 22);
            this.shockwaves.push({
              x: target.x,
              y: target.y,
              radius: target.radius * 0.5,
              maxRadius: target.radius * 2.5,
              color: '#22E58A',
              lifeMs: 0,
              maxLifeMs: 280,
            });
            this.floatingTexts.push({
              x: target.x,
              y: target.y - 10,
              vy: -40,
              text: `TRACK LOCK +${bonus}`,
              color: '#22E58A',
              lifeMs: 0,
              maxLifeMs: 740,
            });
            continue;
          }
        }
      }

      if (ageMs >= target.lifetimeMs) {
        if (target.kind === 'decoy') {
          this.decoysDodged += 1;
          const dodgePts = Math.round(scoring.decoy_dodge_bonus * surgeMult);
          this.addScore(dodgePts, phase.phase_id);
          this.lastCallout = `TRIGGER DISCIPLINE +${dodgePts}`;
          synthAudio.playDecoyDodge();
          this.floatingTexts.push({
            x: target.x,
            y: target.y - 6,
            vy: -30,
            text: `DISCIPLINE +${dodgePts}`,
            color: '#22E58A',
            lifeMs: 0,
            maxLifeMs: 620,
          });
        } else if (target.kind === 'flick' || target.kind === 'overclock') {
          this.combo = 0;
        }
        continue;
      }

      survivors.push(target);
    }
    this.targets = survivors;

    if (nowTs - this.lastHudPushTs >= 60) {
      this.pushHudState(false, nowTs);
    }
  }

  private finishRun(): void {
    this.mode = 'ended';
    this.targets = [];

    const meanRx =
      this.reactionTimes.length > 0
        ? Math.round(
            (this.reactionTimes.reduce((acc, v) => acc + v, 0) / this.reactionTimes.length) * 10,
          ) / 10
        : 350.0;
    const fastestRx =
      this.reactionTimes.length > 0 ? Math.round(Math.min(...this.reactionTimes)) : 350;
    const accuracyPct =
      this.shots > 0 ? Math.round((this.hits / this.shots) * 1000) / 10 : 0.0;
    const totalDecoys = this.decoysDodged + this.decoysHit;
    const disciplinePct =
      totalDecoys > 0 ? Math.round((this.decoysDodged / totalDecoys) * 1000) / 10 : 100.0;

    const gradeObj = getGradeForScore(this.score);
    const topPercent = estimateTopPercentile(this.score);
    const archetype = classifyPlayerArchetype({
      meanReactionMs: meanRx,
      accuracyPct,
      disciplinePct,
      clutchPoints: this.phaseScores.clutch,
      totalScore: this.score,
      tracksCompleted: this.tracksCompleted,
    });

    synthAudio.playRunComplete(gradeObj.grade === 'S+' || gradeObj.grade === 'S');

    const summary: RunSummary = {
      runId: `run-${Date.now().toString(36)}`,
      score: this.score,
      grade: gradeObj.grade,
      gradeLabel: gradeObj.label,
      gradeAccent: gradeObj.accent_hex,
      topPercent,
      archetypeTitle: archetype.title,
      archetypeDesc: archetype.desc,
      meanReactionMs: meanRx,
      fastestReactionMs: fastestRx,
      accuracyPct,
      disciplinePct,
      peakCombo: this.peakCombo,
      clutchPoints: this.phaseScores.clutch,
      hits: this.hits,
      shots: this.shots,
      decoysDodged: this.decoysDodged,
      decoysHit: this.decoysHit,
      tracksCompleted: this.tracksCompleted,
      surgesTriggered: this.surgesTriggered,
      phaseBreakdown: { ...this.phaseScores },
    };

    this.pushHudState(true);
    this.callbacks.onRunComplete(summary);
  }

  private buildHudState(): LiveHudState {
    const durationSec = this.getRunDurationSec();
    const elapsedSec = Math.min(durationSec, this.elapsedMs / 1000);
    const remainingSec = Math.max(0, durationSec - elapsedSec);
    const phase = getPhaseAtTime(this.getMappedPhaseElapsedSec());
    const comboMult = Math.min(phase.combo_cap, 1.0 + this.combo * 0.1);
    const meanRx =
      this.reactionTimes.length > 0
        ? Math.round(
            this.reactionTimes.reduce((acc, v) => acc + v, 0) / this.reactionTimes.length,
          )
        : 0;
    const accuracyPct =
      this.shots > 0 ? Math.round((this.hits / this.shots) * 1000) / 10 : 100;
    const totalDecoys = this.decoysDodged + this.decoysHit;
    const disciplinePct =
      totalDecoys > 0 ? Math.round((this.decoysDodged / totalDecoys) * 1000) / 10 : 100;

    return {
      phaseId: phase.phase_id,
      phaseName: phase.name,
      phaseTagline: phase.tagline,
      timeRemainingSec: remainingSec,
      elapsedSec,
      score: this.score,
      combo: this.combo,
      comboMultiplier: Math.round(comboMult * 10) / 10,
      peakCombo: this.peakCombo,
      surgeCharge: Math.round(this.surgeCharge),
      surgeActive: this.surgeRemainingMs > 0,
      surgeRemainingSec: Math.max(0, this.surgeRemainingMs / 1000),
      accuracyPct,
      meanReactionMs: meanRx,
      disciplinePct,
      clutchPoints: this.phaseScores.clutch,
      isClutch: phase.phase_id === 'clutch',
      lastCallout: this.lastCallout,
    };
  }

  private pushHudState(force: boolean, nowTs = performance.now()): void {
    if (force || nowTs - this.lastHudPushTs >= 60) {
      this.lastHudPushTs = nowTs;
      this.callbacks.onHudUpdate(this.buildHudState());
    }
  }

  private updateVisualFx(dtMs: number): void {
    const dtSec = dtMs / 1000;
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dtMs * 0.025);
    this.screenFlashAlpha = Math.max(0, this.screenFlashAlpha - dtMs * 0.0012);
    this.crosshairRecoil = Math.max(0, this.crosshairRecoil - dtMs * 0.055);

    this.particles = this.particles.filter((p) => {
      p.lifeMs += dtMs;
      p.x += p.vx * dtSec;
      p.y += p.vy * dtSec;
      p.vx *= 0.94;
      p.vy *= 0.94;
      p.alpha = Math.max(0, 1 - p.lifeMs / p.maxLifeMs);
      return p.lifeMs < p.maxLifeMs;
    });

    this.shockwaves = this.shockwaves.filter((s) => {
      s.lifeMs += dtMs;
      const ratio = s.lifeMs / s.maxLifeMs;
      s.radius = s.radius + (s.maxRadius - s.radius) * Math.min(1, ratio * 0.32 + 0.08);
      return s.lifeMs < s.maxLifeMs;
    });

    this.floatingTexts = this.floatingTexts.filter((ft) => {
      ft.lifeMs += dtMs;
      ft.y += ft.vy * dtSec;
      return ft.lifeMs < ft.maxLifeMs;
    });
  }

  private render(): void {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    const isClutch = this.mode === 'playing' && this.currentPhaseId === 'clutch';
    const isSurge = this.mode === 'playing' && this.surgeRemainingMs > 0;

    ctx.save();
    if (this.shakeIntensity > 0.1) {
      const sx = (Math.random() - 0.5) * this.shakeIntensity * 2;
      const sy = (Math.random() - 0.5) * this.shakeIntensity * 2;
      ctx.translate(sx, sy);
    }

    // Base Matte Obsidian Arena backdrop
    const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.45, 40, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
    bgGrad.addColorStop(0, isClutch ? '#161B26' : '#101929');
    bgGrad.addColorStop(1, '#080C12');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    this.drawTacticalGrid(ctx, w, h, isClutch, isSurge);

    // Shockwaves
    for (const sw of this.shockwaves) {
      const alpha = Math.max(0, 1 - sw.lifeMs / sw.maxLifeMs);
      ctx.save();
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2);
      ctx.strokeStyle = sw.color;
      ctx.globalAlpha = alpha * 0.85;
      ctx.lineWidth = 2.6;
      ctx.stroke();
      ctx.restore();
    }

    // Active Targets
    for (const target of this.targets) {
      this.drawTarget(ctx, target);
    }

    // Spark particles
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = p.alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Floating combat callouts
    for (const ft of this.floatingTexts) {
      const alpha = Math.max(0, 1 - ft.lifeMs / ft.maxLifeMs);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.textAlign = 'center';
      ctx.font = '700 16px "Bahnschrift", "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
      if (ft.subtext) {
        ctx.font = '600 11px "Consolas", monospace';
        ctx.fillStyle = '#E2EDF8';
        ctx.fillText(ft.subtext, ft.x, ft.y + 15);
      }
      ctx.restore();
    }

    // Screen flash & Clutch/Surge perimeter aura
    if (this.screenFlashAlpha > 0.005) {
      ctx.save();
      ctx.fillStyle = this.screenFlashColor;
      ctx.globalAlpha = this.screenFlashAlpha;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    if (isClutch || isSurge) {
      const pulse = 0.45 + 0.35 * Math.sin(this.elapsedMs * 0.012);
      ctx.save();
      ctx.strokeStyle = isSurge ? '#38D6FF' : '#FFB020';
      ctx.globalAlpha = pulse;
      ctx.lineWidth = isSurge ? 5 : 4;
      ctx.strokeRect(10, 10, w - 20, h - 20);
      ctx.restore();
    }

    // Reticle
    if (this.mode === 'playing') {
      this.drawCrosshair(ctx, this.mouseX, this.mouseY, isSurge ? '#38D6FF' : isClutch ? '#FFB020' : '#F4F8FC');
    } else if (this.mode === 'attract') {
      this.drawCrosshair(ctx, this.attractReticleX, this.attractReticleY, '#00AEEF');
    }

    ctx.restore();
  }

  private drawTacticalGrid(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    isClutch: boolean,
    isSurge: boolean,
  ): void {
    const gridSize = 64;
    ctx.save();
    ctx.strokeStyle = isSurge
      ? 'rgba(56, 214, 255, 0.09)'
      : isClutch
        ? 'rgba(255, 176, 32, 0.08)'
        : 'rgba(0, 174, 239, 0.065)';
    ctx.lineWidth = 1;

    ctx.beginPath();
    for (let x = gridSize; x < w; x += gridSize) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let y = gridSize; y < h; y += gridSize) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();

    // Subtle geometric center watermark ring
    ctx.strokeStyle = isClutch ? 'rgba(255, 176, 32, 0.14)' : 'rgba(0, 174, 239, 0.12)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.5, Math.min(w, h) * 0.24, 0, Math.PI * 2);
    ctx.stroke();

    // Subtle safe-arena corner ticks
    const safe = this.getSafePlayRect();
    const len = 18;
    ctx.strokeStyle = isClutch ? 'rgba(255, 176, 32, 0.42)' : 'rgba(0, 174, 239, 0.34)';
    ctx.lineWidth = 2;
    const corners: Array<[number, number, number, number]> = [
      [safe.minX - 24, safe.minY - 12, 1, 1],
      [safe.maxX + 24, safe.minY - 12, -1, 1],
      [safe.minX - 24, safe.maxY + 12, 1, -1],
      [safe.maxX + 24, safe.maxY + 12, -1, -1],
    ];
    for (const [cx, cy, dx, dy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx, cy + dy * len);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx + dx * len, cy);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawTarget(ctx: CanvasRenderingContext2D, target: ArenaTarget): void {
    const ageMs = this.elapsedMs - target.spawnedAtMs;
    const lifeRatio = Math.min(1, Math.max(0, ageMs / target.lifetimeMs));
    const popScale = ageMs < 110 ? 0.55 + (ageMs / 110) * 0.45 : 1.0;
    const r = target.radius * popScale;

    ctx.save();

    if (target.kind === 'track') {
      // Motion trail
      for (let i = 0; i < target.trail.length; i += 1) {
        const pt = target.trail[i];
        const tAlpha = (i / target.trail.length) * 0.35;
        ctx.fillStyle = `rgba(56, 214, 255, ${tAlpha})`;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, Math.max(4, r * (i / target.trail.length) * 0.55), 0, Math.PI * 2);
        ctx.fill();
      }

      // Outer orbit halo
      ctx.beginPath();
      ctx.arc(target.x, target.y, r + 6, 0, Math.PI * 2);
      ctx.strokeStyle = target.isTracked ? '#22E58A' : 'rgba(56, 214, 255, 0.45)';
      ctx.lineWidth = target.isTracked ? 3.2 : 2;
      ctx.stroke();

      // Core orb
      const grad = ctx.createRadialGradient(target.x, target.y, 4, target.x, target.y, r);
      grad.addColorStop(0, '#F4F8FC');
      grad.addColorStop(0.55, target.isTracked ? '#22E58A' : '#38D6FF');
      grad.addColorStop(1, 'rgba(0, 174, 239, 0.25)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(target.x, target.y, r, 0, Math.PI * 2);
      ctx.fill();

      // Lock progress arc
      const trackPct = Math.min(1, target.trackHoldMs / target.trackRequiredMs);
      if (trackPct > 0.01) {
        ctx.beginPath();
        ctx.arc(
          target.x,
          target.y,
          r + 12,
          -Math.PI / 2,
          -Math.PI / 2 + Math.PI * 2 * trackPct,
        );
        ctx.strokeStyle = '#22E58A';
        ctx.lineWidth = 4.5;
        ctx.stroke();
      }

      ctx.font = '700 10px "Consolas", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#081018';
      ctx.fillText('TRACK', target.x, target.y + 3);
      ctx.restore();
      return;
    }

    if (target.kind === 'decoy') {
      // Octagonal crimson warning breach (shape + color distinct for colorblind accessibility)
      const sides = 8;
      ctx.beginPath();
      for (let i = 0; i < sides; i += 1) {
        const ang = (Math.PI * 2 * i) / sides + Math.PI / 8;
        const px = target.x + Math.cos(ang) * r;
        const py = target.y + Math.sin(ang) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(255, 59, 92, 0.22)';
      ctx.fill();
      ctx.strokeStyle = '#FF3B5C';
      ctx.lineWidth = 3;
      ctx.stroke();

      // Cross X glyph
      const xSize = r * 0.38;
      ctx.strokeStyle = '#FF758F';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(target.x - xSize, target.y - xSize);
      ctx.lineTo(target.x + xSize, target.y + xSize);
      ctx.moveTo(target.x + xSize, target.y - xSize);
      ctx.lineTo(target.x - xSize, target.y + xSize);
      ctx.stroke();

      // Drain ring
      ctx.beginPath();
      ctx.arc(
        target.x,
        target.y,
        r + 7,
        -Math.PI / 2,
        -Math.PI / 2 + Math.PI * 2 * (1 - lifeRatio),
      );
      ctx.strokeStyle = 'rgba(255, 59, 92, 0.72)';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      ctx.font = '700 10px "Consolas", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#FFC2CE';
      ctx.fillText('HOLD', target.x, target.y + r + 19);
      ctx.restore();
      return;
    }

    // Flick (Sky Cyan) or Overclock (Clutch Amber)
    const isOverclock = target.kind === 'overclock';
    const primary = isOverclock ? '#FFB020' : '#00AEEF';
    const bright = isOverclock ? '#FFE08A' : '#7CE0FF';

    // Shrinking approach timing ring
    const ringRadius = r + (1 - lifeRatio) * 26;
    ctx.beginPath();
    ctx.arc(target.x, target.y, ringRadius, 0, Math.PI * 2);
    ctx.strokeStyle = primary;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Outer node body
    const bodyGrad = ctx.createRadialGradient(target.x, target.y, 2, target.x, target.y, r);
    bodyGrad.addColorStop(0, '#FFFFFF');
    bodyGrad.addColorStop(0.32, bright);
    bodyGrad.addColorStop(0.75, primary);
    bodyGrad.addColorStop(1, isOverclock ? 'rgba(255, 176, 32, 0.28)' : 'rgba(0, 174, 239, 0.25)');
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.arc(target.x, target.y, r, 0, Math.PI * 2);
    ctx.fill();

    // Crisp rim
    ctx.strokeStyle = '#F4F8FC';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(target.x, target.y, r, 0, Math.PI * 2);
    ctx.stroke();

    // Bullseye diamond center
    const d = r * BALANCE_PROFILE.scoring.bullseye_ratio;
    ctx.beginPath();
    ctx.moveTo(target.x, target.y - d);
    ctx.lineTo(target.x + d, target.y);
    ctx.lineTo(target.x, target.y + d);
    ctx.lineTo(target.x - d, target.y);
    ctx.closePath();
    ctx.strokeStyle = '#081018';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    if (isOverclock) {
      ctx.font = '800 10px "Consolas", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#FFE08A';
      ctx.fillText('1.5x', target.x, target.y - r - 8);
    }

    ctx.restore();
  }

  private drawCrosshair(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    color: string,
  ): void {
    const gap = 5 + this.crosshairRecoil * 0.7;
    const arm = 9;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;

    ctx.beginPath();
    ctx.moveTo(x - gap - arm, y);
    ctx.lineTo(x - gap, y);
    ctx.moveTo(x + gap, y);
    ctx.lineTo(x + gap + arm, y);
    ctx.moveTo(x, y - gap - arm);
    ctx.lineTo(x, y - gap);
    ctx.moveTo(x, y + gap);
    ctx.lineTo(x, y + gap + arm);
    ctx.stroke();

    ctx.fillStyle = '#00AEEF';
    ctx.beginPath();
    ctx.arc(x, y, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}
