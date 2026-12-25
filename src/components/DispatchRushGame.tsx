import { useCallback, useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX, Pause, Play, RotateCcw, LogOut } from 'lucide-react';
import type { User } from 'firebase/auth';
import { recordGameRunScore } from '../lib/firestoreWorkspace.ts';

type GamePhase = 'TITLE_MENU' | 'PLAYING' | 'PAUSED' | 'GAME_OVER';

interface DispatchRushGameProps {
  firebaseUser: User | null;
  initialBestScore?: number;
  onExit: () => void;
}

interface Crate {
  x: number;
  y: number;
  kind: 'sku' | 'shield';
  pulse: number;
}

interface Hazard {
  x: number;
  y: number;
  vx: number;
  w: number;
  h: number;
  type: 'freight' | 'drone' | 'cone';
  telegraphTimer: number; // Windup countdown before fast drone dash
  dashed: boolean;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

const LOGICAL_W = 1200;
const LOGICAL_H = 720;
const ROAD_TOP = 104;
const ROAD_BOTTOM = 636;
const BACKDROP_ART = '/src/assets/images/game_logistics_backdrop_1795323295557.jpg';

class SynthAudioEngine {
  private ctx: AudioContext | null = null;
  public muted = false;

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      this.ctx = new AudioContext();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  playTone(freq: number, duration: number, type: OscillatorType, gain = 0.08) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    g.gain.setValueAtTime(gain, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + duration);
  }

  pickup(combo: number) {
    const base = 520 + Math.min(combo, 8) * 55;
    this.playTone(base, 0.09, 'triangle', 0.09);
    setTimeout(() => this.playTone(base * 1.25, 0.11, 'sine', 0.07), 55);
  }

  boost() {
    this.playTone(260, 0.14, 'sawtooth', 0.05);
    setTimeout(() => this.playTone(480, 0.16, 'triangle', 0.06), 60);
  }

  hit() {
    this.playTone(115, 0.2, 'sawtooth', 0.12);
    setTimeout(() => this.playTone(75, 0.25, 'square', 0.08), 50);
  }

  waveClear() {
    [440, 554, 659, 880].forEach((f, idx) => {
      setTimeout(() => this.playTone(f, 0.14, 'triangle', 0.07), idx * 70);
    });
  }

  gameOver() {
    [330, 277, 220, 165].forEach((f, idx) => {
      setTimeout(() => this.playTone(f, 0.22, 'sawtooth', 0.07), idx * 95);
    });
  }
}

export function DispatchRushGame({
  firebaseUser,
  initialBestScore = 0,
  onExit,
}: DispatchRushGameProps) {
  const [phase, setPhase] = useState<GamePhase>('TITLE_MENU');
  const [muted, setMuted] = useState(false);
  const [bestScore, setBestScore] = useState(initialBestScore);
  const [hud, setHud] = useState({
    score: 0,
    combo: 1,
    wave: 1,
    shield: 3,
    crates: 0,
    boostReady: 100,
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const phaseRef = useRef<GamePhase>('TITLE_MENU');
  const audioRef = useRef<SynthAudioEngine>(new SynthAudioEngine());
  const bestScoreRef = useRef<number>(initialBestScore);

  useEffect(() => {
    setBestScore((prev) => Math.max(prev, initialBestScore));
    bestScoreRef.current = Math.max(bestScoreRef.current, initialBestScore);
  }, [initialBestScore]);

  useEffect(() => {
    audioRef.current.muted = muted;
  }, [muted]);

  const simRef = useRef({
    playerX: 160,
    playerY: LOGICAL_H / 2,
    playerVx: 0,
    playerVy: 0,
    squashX: 1,
    squashY: 1,
    boostTimer: 0,
    boostCooldown: 0,
    invulnTimer: 0,
    hitstopTimer: 0,
    shakeMag: 0,
    roadOffset: 0,
    score: 0,
    combo: 1,
    comboTimer: 0,
    wave: 1,
    cratesCollected: 0,
    shield: 3,
    spawnCrateTimer: 0.4,
    spawnHazardTimer: 0.9,
    crates: [] as Crate[],
    hazards: [] as Hazard[],
    particles: [] as Particle[],
  });

  const keysHeldRef = useRef<Set<string>>(new Set());
  const boostJustPressedRef = useRef<boolean>(false);

  const resetSimulation = useCallback(() => {
    simRef.current = {
      playerX: 160,
      playerY: LOGICAL_H / 2,
      playerVx: 0,
      playerVy: 0,
      squashX: 1,
      squashY: 1,
      boostTimer: 0,
      boostCooldown: 0,
      invulnTimer: 0,
      hitstopTimer: 0,
      shakeMag: 0,
      roadOffset: 0,
      score: 0,
      combo: 1,
      comboTimer: 0,
      wave: 1,
      cratesCollected: 0,
      shield: 3,
      spawnCrateTimer: 0.35,
      spawnHazardTimer: 1.0,
      crates: [],
      hazards: [],
      particles: [],
    };
    setHud({
      score: 0,
      combo: 1,
      wave: 1,
      shield: 3,
      crates: 0,
      boostReady: 100,
    });
  }, []);

  const startGame = useCallback(() => {
    resetSimulation();
    phaseRef.current = 'PLAYING';
    setPhase('PLAYING');
    audioRef.current.boost();
  }, [resetSimulation]);

  const togglePause = useCallback(() => {
    if (phaseRef.current === 'PLAYING') {
      phaseRef.current = 'PAUSED';
      setPhase('PAUSED');
    } else if (phaseRef.current === 'PAUSED') {
      phaseRef.current = 'PLAYING';
      setPhase('PLAYING');
    }
  }, []);

  // Input listeners: separated held keys vs edge-triggered boost/pause + window blur cleanup
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)
      ) {
        e.preventDefault();
      }

      if (phaseRef.current === 'TITLE_MENU') {
        if (e.code === 'Enter' || e.code === 'Space') {
          startGame();
        } else if (e.code === 'Escape') {
          onExit();
        }
        return;
      }

      if (phaseRef.current === 'GAME_OVER') {
        if (e.code === 'Enter' || e.code === 'Space') {
          startGame();
        } else if (e.code === 'Escape') {
          onExit();
        }
        return;
      }

      if (e.code === 'Escape' || e.code === 'KeyP') {
        togglePause();
        return;
      }

      if (phaseRef.current === 'PLAYING' && e.code === 'Space' && !e.repeat) {
        boostJustPressedRef.current = true;
      }

      keysHeldRef.current.add(e.code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysHeldRef.current.delete(e.code);
    };

    const onBlur = () => {
      keysHeldRef.current.clear();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [onExit, startGame, togglePause]);

  // Isolated 60fps Canvas Loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let hudSyncAccum = 0;

    const spawnParticles = (
      x: number,
      y: number,
      color: string,
      count: number,
      speed = 240,
    ) => {
      const s = simRef.current;
      for (let i = 0; i < count; i++) {
        if (s.particles.length > 160) s.particles.shift();
        const angle = Math.random() * Math.PI * 2;
        const mag = speed * (0.35 + Math.random() * 0.75);
        s.particles.push({
          x,
          y,
          vx: Math.cos(angle) * mag,
          vy: Math.sin(angle) * mag,
          life: 0.45,
          maxLife: 0.45,
          size: 3 + Math.random() * 4,
          color,
        });
      }
    };

    const finishRun = () => {
      const finalScore = Math.floor(simRef.current.score);
      phaseRef.current = 'GAME_OVER';
      setPhase('GAME_OVER');
      audioRef.current.gameOver();
      const nextBest = Math.max(bestScoreRef.current, finalScore);
      bestScoreRef.current = nextBest;
      setBestScore(nextBest);
      setHud({
        score: finalScore,
        combo: simRef.current.combo,
        wave: simRef.current.wave,
        shield: 0,
        crates: simRef.current.cratesCollected,
        boostReady: 0,
      });

      if (firebaseUser) {
        void recordGameRunScore(
          firebaseUser.uid,
          firebaseUser.displayName || firebaseUser.email || 'JanBazar Driver',
          finalScore,
        ).then((persistedBest) => {
          bestScoreRef.current = Math.max(bestScoreRef.current, persistedBest);
          setBestScore(bestScoreRef.current);
        }).catch(() => {
          // Non-blocking leaderboard save
        });
      }
    };

    const stepSimulation = (dt: number) => {
      const s = simRef.current;

      if (s.hitstopTimer > 0) {
        s.hitstopTimer = Math.max(0, s.hitstopTimer - dt);
        s.shakeMag = Math.max(0, s.shakeMag - dt * 28);
        return;
      }

      const speedScale = 1 + (s.wave - 1) * 0.14;
      const scrollSpeed = (340 + (s.boostTimer > 0 ? 220 : 0)) * speedScale;
      s.roadOffset = (s.roadOffset + scrollSpeed * dt) % 120;

      // Held movement
      const held = keysHeldRef.current;
      let moveX = 0;
      let moveY = 0;
      if (held.has('KeyA') || held.has('ArrowLeft')) moveX -= 1;
      if (held.has('KeyD') || held.has('ArrowRight')) moveX += 1;
      if (held.has('KeyW') || held.has('ArrowUp')) moveY -= 1;
      if (held.has('KeyS') || held.has('ArrowDown')) moveY += 1;

      if (moveX !== 0 && moveY !== 0) {
        const inv = 1 / Math.SQRT2;
        moveX *= inv;
        moveY *= inv;
      }

      // Edge-triggered express boost
      if (boostJustPressedRef.current) {
        boostJustPressedRef.current = false;
        if (s.boostCooldown <= 0) {
          s.boostTimer = 0.36;
          s.boostCooldown = 2.2;
          s.squashX = 1.28;
          s.squashY = 0.78;
          audioRef.current.boost();
          spawnParticles(s.playerX - 24, s.playerY, '#FF6B00', 14, 220);
        }
      }

      s.boostTimer = Math.max(0, s.boostTimer - dt);
      s.boostCooldown = Math.max(0, s.boostCooldown - dt);
      s.invulnTimer = Math.max(0, s.invulnTimer - dt);
      s.shakeMag = Math.max(0, s.shakeMag - dt * 36);

      if (s.comboTimer > 0) {
        s.comboTimer = Math.max(0, s.comboTimer - dt);
        if (s.comboTimer === 0) s.combo = 1;
      }

      const targetSpeed = s.boostTimer > 0 ? 640 : 410;
      s.playerVx = moveX * targetSpeed;
      s.playerVy = moveY * targetSpeed;
      s.playerX = Math.max(70, Math.min(LOGICAL_W - 140, s.playerX + s.playerVx * dt));
      s.playerY = Math.max(
        ROAD_TOP + 34,
        Math.min(ROAD_BOTTOM - 34, s.playerY + s.playerVy * dt),
      );

      // Squash & stretch recovery
      s.squashX += (1 - s.squashX) * Math.min(1, dt * 12);
      s.squashY += (1 - s.squashY) * Math.min(1, dt * 12);

      // Passive distance score
      s.score += 18 * speedScale * dt;

      // Spawn SKU Crates
      s.spawnCrateTimer -= dt;
      if (s.spawnCrateTimer <= 0) {
        s.spawnCrateTimer = Math.max(0.55, 1.15 - s.wave * 0.06);
        const laneY =
          ROAD_TOP + 52 + Math.random() * (ROAD_BOTTOM - ROAD_TOP - 104);
        const kind = s.shield < 3 && Math.random() < 0.14 ? 'shield' : 'sku';
        s.crates.push({
          x: LOGICAL_W + 40,
          y: laneY,
          kind,
          pulse: Math.random() * Math.PI * 2,
        });
      }

      // Spawn Hazards (Freight trucks, Drone couriers with windup telegraph, Cones)
      s.spawnHazardTimer -= dt;
      if (s.spawnHazardTimer <= 0) {
        s.spawnHazardTimer = Math.max(0.45, 1.25 - s.wave * 0.08);
        const roll = Math.random();
        if (roll < 0.45) {
          s.hazards.push({
            x: LOGICAL_W + 90,
            y: ROAD_TOP + 54 + Math.random() * (ROAD_BOTTOM - ROAD_TOP - 108),
            vx: -290 * speedScale,
            w: 84,
            h: 44,
            type: 'freight',
            telegraphTimer: 0,
            dashed: false,
          });
        } else if (roll < 0.8 && s.wave >= 2) {
          // Erratic Courier Drone locks onto current player lane with visible 0.7s windup telegraph
          s.hazards.push({
            x: LOGICAL_W - 60,
            y: s.playerY,
            vx: -140,
            w: 44,
            h: 30,
            type: 'drone',
            telegraphTimer: 0.75,
            dashed: false,
          });
        } else {
          s.hazards.push({
            x: LOGICAL_W + 60,
            y: ROAD_TOP + 50 + Math.random() * (ROAD_BOTTOM - ROAD_TOP - 100),
            vx: -scrollSpeed,
            w: 36,
            h: 36,
            type: 'cone',
            telegraphTimer: 0,
            dashed: false,
          });
        }
      }

      // Update Crates & Collect
      for (let i = s.crates.length - 1; i >= 0; i--) {
        const c = s.crates[i];
        c.x -= scrollSpeed * 0.85 * dt;
        c.pulse += dt * 5;
        const dx = c.x - s.playerX;
        const dy = c.y - s.playerY;
        if (dx * dx + dy * dy < 42 * 42) {
          s.crates.splice(i, 1);
          s.cratesCollected += 1;
          s.combo = Math.min(8, s.combo + 1);
          s.comboTimer = 3.2;
          s.squashX = 1.22;
          s.squashY = 0.82;
          if (c.kind === 'shield') {
            s.shield = Math.min(3, s.shield + 1);
            s.score += 250 * s.combo;
            spawnParticles(c.x, c.y, '#10B981', 16, 260);
          } else {
            s.score += 100 * s.combo;
            spawnParticles(c.x, c.y, '#FF6B00', 14, 240);
          }
          audioRef.current.pickup(s.combo);

          const nextWave = Math.floor(s.cratesCollected / 10) + 1;
          if (nextWave > s.wave) {
            s.wave = nextWave;
            audioRef.current.waveClear();
          }
          continue;
        }
        if (c.x < -60) s.crates.splice(i, 1);
      }

      // Update Hazards & Collisions
      for (let i = s.hazards.length - 1; i >= 0; i--) {
        const h = s.hazards[i];
        if (h.type === 'drone') {
          if (h.telegraphTimer > 0) {
            h.telegraphTimer -= dt;
            // Subtle hover track until lock completes
            h.y += (s.playerY - h.y) * Math.min(1, dt * 2.2);
          } else {
            if (!h.dashed) {
              h.dashed = true;
              h.vx = -780 * speedScale;
            }
            h.x += h.vx * dt;
          }
        } else {
          h.x += h.vx * dt;
        }

        const halfW = h.w / 2 + 24;
        const halfH = h.h / 2 + 16;
        const collided =
          Math.abs(h.x - s.playerX) < halfW && Math.abs(h.y - s.playerY) < halfH;

        if (collided && s.invulnTimer <= 0 && s.boostTimer <= 0) {
          s.hazards.splice(i, 1);
          s.shield -= 1;
          s.combo = 1;
          s.invulnTimer = 1.1;
          s.hitstopTimer = 0.055;
          s.shakeMag = 14;
          s.squashX = 0.72;
          s.squashY = 1.3;
          audioRef.current.hit();
          spawnParticles(s.playerX, s.playerY, '#C4007A', 22, 320);

          if (s.shield <= 0) {
            finishRun();
            return;
          }
          continue;
        }

        if (h.x < -120) s.hazards.splice(i, 1);
      }

      // Update particles
      for (let i = s.particles.length - 1; i >= 0; i--) {
        const p = s.particles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt;
        if (p.life <= 0) s.particles.splice(i, 1);
      }
    };

    const drawCanvas = (ctx: CanvasRenderingContext2D) => {
      const s = simRef.current;
      ctx.save();
      if (s.shakeMag > 0.2) {
        ctx.translate(
          (Math.random() - 0.5) * s.shakeMag,
          (Math.random() - 0.5) * s.shakeMag,
        );
      }

      // Sky & Twilight Logistics Horizon
      const bgGrad = ctx.createLinearGradient(0, 0, 0, LOGICAL_H);
      bgGrad.addColorStop(0, '#120B2B');
      bgGrad.addColorStop(1, '#1E1145');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

      // Express Highway Corridor Surface
      ctx.fillStyle = '#1B1638';
      ctx.fillRect(0, ROAD_TOP, LOGICAL_W, ROAD_BOTTOM - ROAD_TOP);

      ctx.strokeStyle = '#5B14B8';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, ROAD_TOP);
      ctx.lineTo(LOGICAL_W, ROAD_TOP);
      ctx.moveTo(0, ROAD_BOTTOM);
      ctx.lineTo(LOGICAL_W, ROAD_BOTTOM);
      ctx.stroke();

      // Scrolling Lane Markings
      const laneCount = 4;
      const laneStep = (ROAD_BOTTOM - ROAD_TOP) / laneCount;
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 2;
      ctx.setLineDash([44, 36]);
      ctx.lineDashOffset = s.roadOffset;
      for (let l = 1; l < laneCount; l++) {
        const y = ROAD_TOP + laneStep * l;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(LOGICAL_W, y);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Draw Crates & Tier Shields
      for (const c of s.crates) {
        const scale = 1 + Math.sin(c.pulse) * 0.08;
        ctx.save();
        ctx.translate(c.x, c.y);
        ctx.scale(scale, scale);
        ctx.fillStyle = c.kind === 'shield' ? '#10B981' : '#FF6B00';
        ctx.beginPath();
        ctx.roundRect(-16, -16, 32, 32, 7);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 12px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(c.kind === 'shield' ? '+1' : 'SKU', 0, 1);
        ctx.restore();
      }

      // Draw Hazards + Windup Telegraphs
      for (const h of s.hazards) {
        if (h.type === 'drone' && h.telegraphTimer > 0) {
          ctx.save();
          ctx.strokeStyle = 'rgba(244, 63, 94, 0.72)';
          ctx.lineWidth = 2;
          ctx.setLineDash([10, 10]);
          ctx.beginPath();
          ctx.moveTo(40, h.y);
          ctx.lineTo(h.x, h.y);
          ctx.stroke();
          ctx.restore();
        }

        ctx.save();
        ctx.translate(h.x, h.y);
        if (h.type === 'freight') {
          ctx.fillStyle = '#334155';
          ctx.beginPath();
          ctx.roundRect(-h.w / 2, -h.h / 2, h.w, h.h, 8);
          ctx.fill();
          ctx.fillStyle = '#C4007A';
          ctx.fillRect(-h.w / 2 + 6, -h.h / 2 + 6, 14, h.h - 12);
        } else if (h.type === 'drone') {
          ctx.fillStyle = h.telegraphTimer > 0 ? '#F43F5E' : '#C4007A';
          ctx.beginPath();
          ctx.roundRect(-h.w / 2, -h.h / 2, h.w, h.h, 12);
          ctx.fill();
          ctx.fillStyle = '#FDE047';
          ctx.beginPath();
          ctx.arc(-8, 0, 5, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = '#F59E0B';
          ctx.beginPath();
          ctx.moveTo(0, -18);
          ctx.lineTo(17, 16);
          ctx.lineTo(-17, 16);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }

      // Draw Particles
      for (const p of s.particles) {
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Draw Player JanBazar Express Van (squash & stretch + hit flash)
      const blinkHide = s.invulnTimer > 0 && Math.floor(s.invulnTimer * 18) % 2 === 0;
      if (!blinkHide) {
        ctx.save();
        ctx.translate(s.playerX, s.playerY);
        ctx.scale(s.squashX, s.squashY);

        // Headlight cone
        ctx.fillStyle = 'rgba(255, 190, 92, 0.14)';
        ctx.beginPath();
        ctx.moveTo(30, -12);
        ctx.lineTo(145, -38);
        ctx.lineTo(145, 38);
        ctx.lineTo(30, 12);
        ctx.closePath();
        ctx.fill();

        // Van Chassis
        ctx.fillStyle = s.boostTimer > 0 ? '#FF6B00' : '#5B14B8';
        ctx.beginPath();
        ctx.roundRect(-34, -20, 68, 40, 10);
        ctx.fill();

        // Windshield & Brand Stripe
        ctx.fillStyle = '#E0E7FF';
        ctx.beginPath();
        ctx.roundRect(14, -14, 14, 28, 4);
        ctx.fill();

        ctx.fillStyle = s.boostTimer > 0 ? '#FFFFFF' : '#FF6B00';
        ctx.fillRect(-24, -5, 30, 10);

        ctx.restore();
      }

      ctx.restore();
    };

    const tick = (now: number) => {
      const rawDt = (now - lastTime) / 1000;
      lastTime = now;
      const dt = Math.min(rawDt, 0.05);

      if (phaseRef.current === 'PLAYING') {
        stepSimulation(dt);
        hudSyncAccum += dt;
        if (hudSyncAccum >= 0.08 && phaseRef.current === 'PLAYING') {
          hudSyncAccum = 0;
          const s = simRef.current;
          setHud({
            score: Math.floor(s.score),
            combo: s.combo,
            wave: s.wave,
            shield: s.shield,
            crates: s.cratesCollected,
            boostReady:
              s.boostCooldown <= 0
                ? 100
                : Math.round(((2.2 - s.boostCooldown) / 2.2) * 100),
          });
        }
      }

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (ctx) {
        drawCanvas(ctx);
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [firebaseUser]);

  return (
    <div className="fixed inset-0 z-50 bg-[#120B2B] text-white select-none overflow-hidden flex items-center justify-center">
      {/* Isolated Playfield Canvas (Always mounted cleanly in container) */}
      <canvas
        ref={canvasRef}
        width={LOGICAL_W}
        height={LOGICAL_H}
        className="h-full w-full object-contain"
      />

      {/* TITLE SCREEN OVERLAY */}
      {phase === 'TITLE_MENU' && (
        <div className="absolute inset-0 flex items-center bg-[#120B2B]">
          <img
            src={BACKDROP_ART}
            alt="JanBazar Smart Logistics Highway"
            referrerPolicy="no-referrer"
            className="absolute inset-0 h-full w-full object-cover opacity-80"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#120B2B] via-[#120B2B]/85 to-transparent" />

          <div className="relative z-10 max-w-xl px-8 sm:px-14 space-y-6">
            {/* Bespoke Inline SVG Title Lockup */}
            <svg
              viewBox="0 0 460 118"
              className="w-full max-w-md h-auto"
              aria-label="JanBazar Dispatch Rush"
            >
              <rect x="0" y="10" width="6" height="96" rx="3" fill="#FF6B00" />
              <text
                x="22"
                y="42"
                fill="#E9D5FF"
                fontFamily="Plus Jakarta Sans, sans-serif"
                fontSize="16"
                fontWeight="700"
                letterSpacing="4"
              >
                JANBAZAR LOGISTICS ARCADE
              </text>
              <text
                x="20"
                y="96"
                fill="#FFFFFF"
                fontFamily="Plus Jakarta Sans, sans-serif"
                fontSize="48"
                fontWeight="800"
              >
                DISPATCH RUSH
              </text>
            </svg>

            <p className="text-sm sm:text-base text-slate-200 leading-relaxed max-w-md">
              Pilot the express supply van across regional corridors. Collect SKU crates for multiplier streaks, dodge locked courier drones, and survive rising dispatch waves.
            </p>

            <div className="flex items-center gap-6 text-xs text-slate-300 font-mono tabular-nums">
              <span>BEST SCORE: {bestScore.toLocaleString('en-IN')}</span>
              <span>·</span>
              <span>3 SHIELD UNITS</span>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={startGame}
                className="inline-flex items-center gap-2 rounded-lg bg-[#FF6B00] px-6 py-3 text-sm font-semibold text-white hover:bg-[#E05E00] transition-colors cursor-pointer"
              >
                <Play className="h-4 w-4" />
                Start Dispatch Run
              </button>
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                className="inline-flex items-center gap-2 rounded-lg border border-white/25 bg-white/10 px-4 py-3 text-xs font-medium text-white hover:bg-white/15 transition-colors cursor-pointer"
              >
                {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                {muted ? 'Audio Muted' : 'Audio On'}
              </button>
              <button
                type="button"
                onClick={onExit}
                className="inline-flex items-center gap-2 rounded-lg border border-white/20 px-4 py-3 text-xs font-medium text-slate-200 hover:bg-white/10 transition-colors cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
                Exit to ERP
              </button>
            </div>

            <p className="text-xs font-mono text-slate-300/90 tracking-wide">
              WASD / Arrows Move · Space Express Boost · P / Esc Pause
            </p>
          </div>
        </div>
      )}

      {/* LOW-OCCLUSION PERIMETER HUD (>= 85% playfield unobstructed, pointer-events: none wrapper) */}
      {phase !== 'TITLE_MENU' && (
        <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-4 sm:p-6">
          <div className="flex items-start justify-between gap-4">
            {/* Top-Left Telemetry Cluster */}
            <div className="flex items-center gap-5 rounded-lg bg-[#120B2B]/85 px-4 py-2.5 border border-white/15 font-mono tabular-nums">
              <div>
                <div className="text-[10px] text-slate-400">SCORE</div>
                <div className="text-lg font-bold text-white">
                  {hud.score.toLocaleString('en-IN')}
                </div>
              </div>
              <div className="h-7 w-px bg-white/15" />
              <div>
                <div className="text-[10px] text-slate-400">COMBO</div>
                <div className="text-lg font-bold text-[#FF6B00]">{hud.combo}x</div>
              </div>
              <div className="h-7 w-px bg-white/15" />
              <div>
                <div className="text-[10px] text-slate-400">WAVE</div>
                <div className="text-lg font-bold text-violet-300">{hud.wave}</div>
              </div>
            </div>

            {/* Top-Right Shield, Boost & Controls */}
            <div className="pointer-events-auto flex items-center gap-2.5 rounded-lg bg-[#120B2B]/85 px-4 py-2.5 border border-white/15 font-mono tabular-nums">
              <div className="mr-2 text-right">
                <div className="text-[10px] text-slate-400">SHIELD · BOOST</div>
                <div className="text-xs font-semibold text-white">
                  {hud.shield}/3 · {hud.boostReady}%
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                aria-label="Toggle audio mute"
                className="rounded-md border border-white/20 p-1.5 text-slate-200 hover:bg-white/10 cursor-pointer"
              >
                {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={togglePause}
                aria-label="Pause game"
                className="rounded-md border border-white/20 p-1.5 text-slate-200 hover:bg-white/10 cursor-pointer"
              >
                {phase === 'PAUSED' ? (
                  <Play className="h-4 w-4" />
                ) : (
                  <Pause className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          <div className="flex justify-center">
            <span className="text-[11px] font-mono text-white/55">
              CRATES DELIVERED: {hud.crates} · WASD / ARROWS · SPACE BOOST · P PAUSE
            </span>
          </div>
        </div>
      )}

      {/* PAUSE / GAME OVER MODAL */}
      {(phase === 'PAUSED' || phase === 'GAME_OVER') && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#120B2B]/80 p-4">
          <div className="w-full max-w-md rounded-xl border border-white/20 bg-[#1B123B] p-6 space-y-5 text-center">
            <h2 className="text-2xl font-bold text-white">
              {phase === 'PAUSED' ? 'Run Paused' : 'Dispatch Run Complete'}
            </h2>

            <div className="grid grid-cols-3 gap-3 border-y border-white/15 py-4 font-mono tabular-nums">
              <div>
                <div className="text-[11px] text-slate-400">SCORE</div>
                <div className="mt-1 text-lg font-bold text-white">
                  {hud.score.toLocaleString('en-IN')}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">BEST</div>
                <div className="mt-1 text-lg font-bold text-[#FF6B00]">
                  {bestScore.toLocaleString('en-IN')}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">CRATES</div>
                <div className="mt-1 text-lg font-bold text-emerald-400">
                  {hud.crates}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3">
              {phase === 'PAUSED' ? (
                <button
                  type="button"
                  onClick={togglePause}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#FF6B00] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#E05E00] cursor-pointer"
                >
                  <Play className="h-4 w-4" />
                  Resume
                </button>
              ) : (
                <button
                  type="button"
                  onClick={startGame}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#FF6B00] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#E05E00] cursor-pointer"
                >
                  <RotateCcw className="h-4 w-4" />
                  Play Again
                </button>
              )}
              <button
                type="button"
                onClick={onExit}
                className="inline-flex items-center gap-2 rounded-lg border border-white/20 px-4 py-2.5 text-xs font-medium text-slate-200 hover:bg-white/10 cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
                Exit to ERP
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
