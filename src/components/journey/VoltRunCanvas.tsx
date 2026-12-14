import { useEffect, useRef, useState } from 'react';
import { playBossHit, playCorrectGate, playLaneSwitch, playOrbCollect, playWrongGate } from '../../services/soundEffects';

export interface VoltRunQuestion {
  id: string;
  type: 'mcq' | 'tf' | 'numeric';
  stem: string;
  options: string[];
  numeric?: { unit?: string };
  topic: string;
  difficulty: number;
  bloom: string;
  hintsCount: number;
}

export interface VoltRunCanvasProps {
  question: VoltRunQuestion;
  questionIndex: number;
  totalQuestions: number;
  zone: number;
  isBoss: boolean;
  bossHp: number;
  maxBossHp: number;
  combo: number;
  orbCoins: number;
  paused: boolean;
  submitting: boolean;
  feedbackState: {
    status: 'none' | 'correct' | 'wrong';
    correctIndex?: number;
    selectedIndex?: number;
  };
  onOrbCollected: () => void;
  onSelectDoor: (optionIndex: number) => void;
  onSubmitNumeric: (value: number) => void;
  onTogglePause: () => void;
  onRequestHint: () => void;
  onLowFps: (avgFps: number) => void;
  onFpsSample?: (avgFps: number) => void;
}

const DOOR_BADGES = [
  { letter: 'A', shape: '●' },
  { letter: 'B', shape: '▲' },
  { letter: 'C', shape: '■' },
  { letter: 'D', shape: '◆' },
] as const;

interface OrbItem {
  lane: number;
  z: number; // 0 = horizon, 1 = player plane
  collected: boolean;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  radius: number;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawVoltyCharacter(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  mood: 'run' | 'happy' | 'sad',
  elapsedSec: number,
) {
  ctx.save();
  const bob = mood === 'run' ? Math.sin(elapsedSec * 12) * 3.5 : mood === 'happy' ? -Math.abs(Math.sin(elapsedSec * 10)) * 12 : 4;
  const tilt = mood === 'sad' ? 0.08 : 0;
  ctx.translate(cx, cy + bob);
  ctx.rotate(tilt);
  ctx.scale(scale, scale);

  // Shadow on track
  ctx.fillStyle = 'rgba(15, 10, 40, 0.45)';
  ctx.beginPath();
  ctx.ellipse(0, 34 - bob * 0.5, 22, 6, 0, 0, Math.PI * 2);
  ctx.fill();

  // Antenna
  ctx.strokeStyle = '#AB97FF';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, -24);
  ctx.lineTo(0, -34);
  ctx.stroke();
  ctx.fillStyle = '#B8EE45';
  ctx.strokeStyle = '#2A2259';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, -37, 4.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Head
  drawRoundedRect(ctx, -22, -25, 44, 32, 10);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#AB97FF';
  ctx.lineWidth = 2.8;
  ctx.stroke();

  // Visor
  drawRoundedRect(ctx, -16, -19, 32, 20, 6);
  ctx.fillStyle = '#2A2259';
  ctx.fill();

  // Eyes & smile
  ctx.fillStyle = '#B8EE45';
  ctx.strokeStyle = '#B8EE45';
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  if (mood === 'happy') {
    ctx.beginPath();
    ctx.arc(-7, -10, 3.5, Math.PI, 0);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(7, -10, 3.5, Math.PI, 0);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -6, 5, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
  } else if (mood === 'sad') {
    ctx.beginPath();
    ctx.ellipse(-7, -11, 2.5, 3, 0, 0, Math.PI * 2);
    ctx.ellipse(7, -11, 2.5, 3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, -2, 4.5, 1.15 * Math.PI, 1.85 * Math.PI);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.ellipse(-7, -11, 3, 4, 0, 0, Math.PI * 2);
    ctx.ellipse(7, -11, 3, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, -6, 4.5, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
  }

  // Body
  drawRoundedRect(ctx, -14, 9, 28, 21, 8);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#AB97FF';
  ctx.lineWidth = 2.8;
  ctx.stroke();

  // Core badge
  ctx.fillStyle = '#B8EE45';
  ctx.beginPath();
  ctx.arc(0, 19, 4, 0, Math.PI * 2);
  ctx.fill();

  // Hands
  const armWave = mood === 'happy' ? -10 : mood === 'run' ? Math.sin(elapsedSec * 12) * 4 : 4;
  ctx.fillStyle = '#AB97FF';
  ctx.strokeStyle = '#2A2259';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(-20, 17 + armWave, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(20, 17 - armWave, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.restore();
}

function drawBossSprite(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  hp: number,
  maxHp: number,
  hitFlash: number,
  elapsedSec: number,
) {
  ctx.save();
  const hover = Math.sin(elapsedSec * 3.5) * 4;
  ctx.translate(cx, cy + hover);

  // Glow aura
  ctx.fillStyle = hitFlash > 0 ? 'rgba(184, 238, 69, 0.35)' : 'rgba(171, 151, 255, 0.24)';
  ctx.beginPath();
  ctx.arc(0, 0, 36, 0, Math.PI * 2);
  ctx.fill();

  // Boss body hex-shield
  ctx.fillStyle = hitFlash > 0 ? '#FFFFFF' : '#1E1747';
  ctx.strokeStyle = hitFlash > 0 ? '#B8EE45' : '#AB97FF';
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, -28, -22, 56, 42, 12);
  ctx.fill();
  ctx.stroke();

  // Crown spikes
  ctx.fillStyle = '#B8EE45';
  ctx.beginPath();
  ctx.moveTo(-16, -22);
  ctx.lineTo(-10, -32);
  ctx.lineTo(-4, -22);
  ctx.lineTo(0, -35);
  ctx.lineTo(4, -22);
  ctx.lineTo(10, -32);
  ctx.lineTo(16, -22);
  ctx.closePath();
  ctx.fill();

  // Boss visor eyes
  ctx.fillStyle = hitFlash > 0 ? '#2A2259' : '#B8EE45';
  ctx.beginPath();
  ctx.moveTo(-15, -6);
  ctx.lineTo(-5, -2);
  ctx.lineTo(-15, 2);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(15, -6);
  ctx.lineTo(5, -2);
  ctx.lineTo(15, 2);
  ctx.closePath();
  ctx.fill();

  // HP Bar above Boss
  const barW = 92;
  const barH = 8;
  const pct = Math.max(0, Math.min(1, hp / Math.max(1, maxHp)));
  ctx.fillStyle = '#150F33';
  drawRoundedRect(ctx, -barW / 2, -46, barW, barH, 4);
  ctx.fill();
  ctx.fillStyle = pct > 0.4 ? '#B8EE45' : '#FF7B7B';
  if (pct > 0) {
    drawRoundedRect(ctx, -barW / 2, -46, barW * pct, barH, 4);
    ctx.fill();
  }
  ctx.font = '700 10px "Plus Jakarta Sans", sans-serif';
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.fillText(`BOSS HP ${hp}/${maxHp}`, 0, -51);

  ctx.restore();
}

export function VoltRunCanvas({
  question,
  questionIndex,
  totalQuestions,
  zone,
  isBoss,
  bossHp,
  maxBossHp,
  combo,
  orbCoins,
  paused,
  submitting,
  feedbackState,
  onOrbCollected,
  onSelectDoor,
  onSubmitNumeric,
  onTogglePause,
  onRequestHint,
  onLowFps,
  onFpsSample,
}: VoltRunCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [numericInput, setNumericInput] = useState('');

  // Reset numeric input on question change
  useEffect(() => {
    setNumericInput('');
  }, [question.id]);

  // Keep latest callbacks/props in refs so the rAF loop never restarts needlessly
  const propsRef = useRef({
    question,
    questionIndex,
    totalQuestions,
    zone,
    isBoss,
    bossHp,
    maxBossHp,
    combo,
    orbCoins,
    paused,
    submitting,
    feedbackState,
    onOrbCollected,
    onSelectDoor,
    onTogglePause,
    onRequestHint,
    onLowFps,
    onFpsSample,
  });

  propsRef.current = {
    question,
    questionIndex,
    totalQuestions,
    zone,
    isBoss,
    bossHp,
    maxBossHp,
    combo,
    orbCoins,
    paused,
    submitting,
    feedbackState,
    onOrbCollected,
    onSelectDoor,
    onTogglePause,
    onRequestHint,
    onLowFps,
    onFpsSample,
  };

  const doorCount =
    question.type === 'numeric'
      ? 3
      : question.type === 'tf'
        ? Math.max(2, Math.min(2, question.options.length || 2))
        : Math.max(2, Math.min(4, question.options.length || 4));

  // Mutable simulation state inside ref
  const simRef = useRef({
    laneCount: doorCount,
    targetLane: Math.floor(doorCount / 2),
    heroLanePos: Math.floor(doorCount / 2),
    scrollOffset: 0,
    phase: 'orbs' as 'orbs' | 'gate' | 'resolved',
    phaseTimer: 0,
    gateZ: 0,
    orbs: [] as OrbItem[],
    particles: [] as Particle[],
    shakeTimer: 0,
    bossHitFlash: 0,
    lastQuestionId: '',
    elapsed: 0,
    lowFpsSeconds: 0,
    lowFpsTriggered: false,
    fpsAccumulator: 0,
    fpsFrames: 0,
    currentFps: 60,
  });

  // Reset per question
  useEffect(() => {
    const lanes =
      question.type === 'numeric'
        ? 3
        : question.type === 'tf'
          ? 2
          : Math.max(2, Math.min(4, question.options.length || 4));
    const midLane = Math.floor(lanes / 2);
    const orbs: OrbItem[] = [
      { lane: 0, z: 0.15, collected: false },
      { lane: Math.min(lanes - 1, 1), z: 0.42, collected: false },
      { lane: lanes - 1, z: 0.68, collected: false },
    ];
    simRef.current.laneCount = lanes;
    simRef.current.targetLane = midLane;
    simRef.current.heroLanePos = midLane;
    simRef.current.phase = question.type === 'numeric' ? 'orbs' : 'orbs';
    simRef.current.phaseTimer = 0;
    simRef.current.gateZ = 0;
    simRef.current.orbs = orbs;
    simRef.current.lastQuestionId = question.id;
  }, [question.id, question.options.length, question.type]);

  // Trigger particles & audio when feedbackState transitions
  const prevFeedbackRef = useRef<string>('none');
  useEffect(() => {
    const key = `${question.id}_${feedbackState.status}`;
    if (prevFeedbackRef.current === key) return;
    prevFeedbackRef.current = key;

    const canvas = canvasRef.current;
    const w = canvas ? canvas.clientWidth : 640;
    const h = canvas ? canvas.clientHeight : 420;
    const sim = simRef.current;

    if (feedbackState.status === 'correct') {
      playCorrectGate();
      if (isBoss) {
        playBossHit();
        sim.bossHitFlash = 0.45;
      }
      sim.shakeTimer = 0.18;
      for (let i = 0; i < 24; i++) {
        const angle = (Math.PI * 2 * i) / 24;
        const speed = 70 + Math.random() * 140;
        sim.particles.push({
          x: w / 2,
          y: h * 0.72,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 40,
          life: 0,
          maxLife: 0.7,
          color: i % 2 === 0 ? '#B8EE45' : '#AB97FF',
          radius: 3 + Math.random() * 4,
        });
      }
    } else if (feedbackState.status === 'wrong') {
      playWrongGate();
      sim.shakeTimer = 0.3;
    }
  }, [feedbackState.status, isBoss, question.id]);

  // Steer helpers
  const moveLeft = () => {
    const sim = simRef.current;
    if (propsRef.current.paused || propsRef.current.submitting || propsRef.current.feedbackState.status !== 'none') return;
    if (sim.targetLane > 0) {
      sim.targetLane -= 1;
      playLaneSwitch();
    }
  };

  const moveRight = () => {
    const sim = simRef.current;
    if (propsRef.current.paused || propsRef.current.submitting || propsRef.current.feedbackState.status !== 'none') return;
    if (sim.targetLane < sim.laneCount - 1) {
      sim.targetLane += 1;
      playLaneSwitch();
    }
  };

  const selectLaneDirect = (laneIndex: number) => {
    const sim = simRef.current;
    if (propsRef.current.paused || propsRef.current.submitting || propsRef.current.feedbackState.status !== 'none') return;
    if (laneIndex >= 0 && laneIndex < sim.laneCount) {
      if (sim.targetLane !== laneIndex) {
        sim.targetLane = laneIndex;
        playLaneSwitch();
      }
      // If gate is visible and user taps directly on a door, accelerate gate arrival smoothly
      if (sim.phase === 'gate' && sim.gateZ > 0.35 && propsRef.current.question.type !== 'numeric') {
        sim.gateZ = Math.max(sim.gateZ, 0.96);
      }
    }
  };

  // Keyboard bindings
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        moveLeft();
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        moveRight();
      } else if (e.key === 'p' || e.key === 'P' || e.key === 'Escape') {
        e.preventDefault();
        propsRef.current.onTogglePause();
      } else if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        propsRef.current.onRequestHint();
      } else if (['1', '2', '3', '4'].includes(e.key)) {
        const idx = Number(e.key) - 1;
        if (idx < simRef.current.laneCount) {
          e.preventDefault();
          selectLaneDirect(idx);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Main Canvas rAF Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = 640;
    let height = 420;

    const updateSize = () => {
      const rect = container.getBoundingClientRect();
      width = Math.max(300, Math.floor(rect.width));
      height = Math.max(340, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    updateSize();
    const resizeObserver = new ResizeObserver(updateSize);
    resizeObserver.observe(container);

    let rafId = 0;
    let lastTs = performance.now();
    let isTabHidden = document.hidden;

    const handleVisibility = () => {
      isTabHidden = document.hidden;
      lastTs = performance.now();
      if (isTabHidden && !propsRef.current.paused) {
        propsRef.current.onTogglePause();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    const projectLaneX = (laneFloat: number, z: number, laneCount: number): number => {
      const topWidth = width * 0.42;
      const bottomWidth = width * 0.88;
      const trackW = topWidth + (bottomWidth - topWidth) * z;
      const leftEdge = (width - trackW) / 2;
      const laneW = trackW / laneCount;
      return leftEdge + laneW * (laneFloat + 0.5);
    };

    const projectY = (z: number): number => {
      const horizonY = height * 0.24;
      const bottomY = height * 0.92;
      return horizonY + (bottomY - horizonY) * Math.pow(z, 1.25);
    };

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      const rawDt = (now - lastTs) / 1000;
      lastTs = now;
      const dt = Math.min(Math.max(rawDt, 0), 0.05);

      const {
        question: q,
        zone: activeZone,
        isBoss: bossMode,
        bossHp: hp,
        maxBossHp: maxHp,
        paused: isPaused,
        submitting: isSubmitting,
        feedbackState: fb,
      } = propsRef.current;
      const sim = simRef.current;

      const isWaiting = isPaused || isTabHidden || isSubmitting || fb.status !== 'none' || q.type === 'numeric';

      // FPS monitoring only when actively animating
      if (!isWaiting && dt > 0) {
        sim.fpsAccumulator += dt;
        sim.fpsFrames += 1;
        if (sim.fpsAccumulator >= 1.0) {
          const fps = Math.round(sim.fpsFrames / sim.fpsAccumulator);
          sim.currentFps = fps;
          propsRef.current.onFpsSample?.(fps);
          if (fps < 30) {
            sim.lowFpsSeconds += 1;
            if (sim.lowFpsSeconds >= 5 && !sim.lowFpsTriggered) {
              sim.lowFpsTriggered = true;
              propsRef.current.onLowFps(fps);
            }
          } else {
            sim.lowFpsSeconds = 0;
          }
          sim.fpsAccumulator = 0;
          sim.fpsFrames = 0;
        }
      }

      // Simulation update
      const speedFactor = 1 + (activeZone - 1) * 0.1;
      if (!isPaused && !isTabHidden) {
        sim.elapsed += dt;
        if (sim.shakeTimer > 0) sim.shakeTimer = Math.max(0, sim.shakeTimer - dt);
        if (sim.bossHitFlash > 0) sim.bossHitFlash = Math.max(0, sim.bossHitFlash - dt);

        // Smooth lane interpolation
        sim.heroLanePos += (sim.targetLane - sim.heroLanePos) * Math.min(1, dt * 14);

        // Update particles
        for (let i = sim.particles.length - 1; i >= 0; i--) {
          const p = sim.particles[i];
          p.life += dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.vy += 220 * dt;
          if (p.life >= p.maxLife) {
            sim.particles.splice(i, 1);
          }
        }

        if (!isSubmitting && fb.status === 'none') {
          sim.scrollOffset = (sim.scrollOffset + dt * 0.7 * speedFactor) % 1;

          // Update orbs
          for (const orb of sim.orbs) {
            if (orb.collected) continue;
            orb.z += dt * 0.48 * speedFactor;
            if (orb.z >= 0.78 && orb.z <= 0.94 && Math.abs(sim.heroLanePos - orb.lane) < 0.45) {
              orb.collected = true;
              playOrbCollect();
              propsRef.current.onOrbCollected();
              const ox = projectLaneX(orb.lane, orb.z, sim.laneCount);
              const oy = projectY(orb.z);
              for (let k = 0; k < 10; k++) {
                const ang = (Math.PI * 2 * k) / 10;
                sim.particles.push({
                  x: ox,
                  y: oy,
                  vx: Math.cos(ang) * 90,
                  vy: Math.sin(ang) * 90,
                  life: 0,
                  maxLife: 0.45,
                  color: '#B8EE45',
                  radius: 3.5,
                });
              }
            }
            if (orb.z > 1.05 && sim.phase === 'orbs') {
              orb.z = 0.08;
              orb.lane = Math.floor(Math.random() * sim.laneCount);
              orb.collected = false;
            }
          }

          // Phase progression: orb run (2.2s) -> gate approach (unless numeric)
          if (q.type !== 'numeric') {
            if (sim.phase === 'orbs') {
              sim.phaseTimer += dt;
              if (sim.phaseTimer >= 2.2) {
                sim.phase = 'gate';
                sim.gateZ = 0.05;
              }
            } else if (sim.phase === 'gate') {
              sim.gateZ += dt * 0.24 * speedFactor;
              if (sim.gateZ >= 0.94) {
                sim.phase = 'resolved';
                const chosenLane = Math.max(0, Math.min(sim.laneCount - 1, Math.round(sim.heroLanePos)));
                propsRef.current.onSelectDoor(chosenLane);
              }
            }
          }
        }
      }

      // Render Frame
      ctx.save();
      if (sim.shakeTimer > 0) {
        const mag = (sim.shakeTimer / 0.3) * 6;
        ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
      }

      // 1. Indigo Deep Sky Gradient
      const skyGrad = ctx.createLinearGradient(0, 0, 0, height);
      skyGrad.addColorStop(0, '#1C1544');
      skyGrad.addColorStop(0.32, '#2A2259');
      skyGrad.addColorStop(1, '#140F33');
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, width, height);

      // Subtle horizon glow
      const horizonY = height * 0.24;
      const glow = ctx.createRadialGradient(width / 2, horizonY, 10, width / 2, horizonY, width * 0.45);
      glow.addColorStop(0, 'rgba(171, 151, 255, 0.25)');
      glow.addColorStop(1, 'rgba(42, 34, 89, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, horizonY + 80);

      // 2. Track Trapezoid
      const topW = width * 0.42;
      const botW = width * 0.88;
      const topLeft = (width - topW) / 2;
      const botLeft = (width - botW) / 2;

      ctx.beginPath();
      ctx.moveTo(topLeft, horizonY);
      ctx.lineTo(topLeft + topW, horizonY);
      ctx.lineTo(botLeft + botW, height);
      ctx.lineTo(botLeft, height);
      ctx.closePath();
      ctx.fillStyle = '#221B4D';
      ctx.fill();

      // Track neon edges
      ctx.strokeStyle = '#AB97FF';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(topLeft, horizonY);
      ctx.lineTo(botLeft, height);
      ctx.moveTo(topLeft + topW, horizonY);
      ctx.lineTo(botLeft + botW, height);
      ctx.stroke();

      // Perspective horizontal stripes
      for (let s = 0; s < 6; s++) {
        const z = ((s / 6) + sim.scrollOffset * (1 / 6)) % 1;
        const y = projectY(z);
        const wAtZ = topW + (botW - topW) * z;
        const lx = (width - wAtZ) / 2;
        ctx.strokeStyle = `rgba(171, 151, 255, ${0.08 + z * 0.14})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(lx, y);
        ctx.lineTo(lx + wAtZ, y);
        ctx.stroke();
      }

      // Lane dividers
      for (let l = 1; l < sim.laneCount; l++) {
        const frac = l / sim.laneCount;
        const tx = topLeft + topW * frac;
        const bx = botLeft + botW * frac;
        ctx.strokeStyle = 'rgba(171, 151, 255, 0.32)';
        ctx.setLineDash([10, 10]);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(tx, horizonY);
        ctx.lineTo(bx, height);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 3. Boss Sprite at Horizon if Boss Level
      if (bossMode) {
        drawBossSprite(ctx, width / 2, horizonY - 2, hp, maxHp, sim.bossHitFlash, sim.elapsed);
      }

      // 4. Collectible Lime Orbs
      for (const orb of sim.orbs) {
        if (orb.collected || orb.z < 0.05 || orb.z > 1.0) continue;
        const ox = projectLaneX(orb.lane, orb.z, sim.laneCount);
        const oy = projectY(orb.z);
        const r = 7 + orb.z * 11;

        ctx.fillStyle = 'rgba(184, 238, 69, 0.25)';
        ctx.beginPath();
        ctx.arc(ox, oy, r * 1.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#B8EE45';
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(ox, oy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // 5. Answer Doors Gate
      if ((sim.phase === 'gate' || sim.phase === 'resolved') && q.type !== 'numeric') {
        const gz = Math.min(0.95, Math.max(0.08, sim.gateZ));
        const gy = projectY(gz);
        const trackW = topW + (botW - topW) * gz;
        const leftEdge = (width - trackW) / 2;
        const laneW = trackW / sim.laneCount;
        const doorH = 26 + gz * 66;
        const doorW = laneW * 0.86;

        for (let i = 0; i < sim.laneCount; i++) {
          const badge = DOOR_BADGES[i] || DOOR_BADGES[0];
          const dx = leftEdge + laneW * i + (laneW - doorW) / 2;
          const dy = gy - doorH;
          const isTarget = i === sim.targetLane;
          const isCorrectDoor = fb.status !== 'none' && fb.correctIndex === i;
          const isWrongChosen = fb.status === 'wrong' && fb.selectedIndex === i;

          ctx.save();
          drawRoundedRect(ctx, dx, dy, doorW, doorH, 10);
          if (isCorrectDoor) {
            ctx.fillStyle = '#B8EE45';
            ctx.strokeStyle = '#FFFFFF';
            ctx.lineWidth = 3.5;
          } else if (isWrongChosen) {
            ctx.fillStyle = '#6B283B';
            ctx.strokeStyle = '#FF7B7B';
            ctx.lineWidth = 3;
          } else if (isTarget) {
            ctx.fillStyle = '#3B2F7D';
            ctx.strokeStyle = '#B8EE45';
            ctx.lineWidth = 3.2;
          } else {
            ctx.fillStyle = '#2A2259';
            ctx.strokeStyle = '#AB97FF';
            ctx.lineWidth = 2;
          }
          ctx.fill();
          ctx.stroke();

          // Door Letter + Shape Badge
          const fontSize = Math.max(11, Math.round(11 + gz * 10));
          ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
          ctx.fillStyle = isCorrectDoor ? '#1A1438' : '#FFFFFF';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`${badge.letter} ${badge.shape}`, dx + doorW / 2, dy + doorH * 0.38);

          // Option snippet inside door when close enough
          if (gz > 0.38 && q.options[i]) {
            const snippet =
              q.options[i].length > 16 ? `${q.options[i].slice(0, 14)}…` : q.options[i];
            ctx.font = `600 ${Math.max(9, Math.round(9 + gz * 4))}px "Plus Jakarta Sans", sans-serif`;
            ctx.fillStyle = isCorrectDoor ? '#1A1438' : '#D9D2FF';
            ctx.fillText(snippet, dx + doorW / 2, dy + doorH * 0.72);
          }
          ctx.restore();
        }
      }

      // 6. Hero VOLTY on Track
      const heroZ = 0.85;
      const heroX = projectLaneX(sim.heroLanePos, heroZ, sim.laneCount);
      const heroY = projectY(heroZ) - 10;
      const voltyMood =
        fb.status === 'correct' ? 'happy' : fb.status === 'wrong' ? 'sad' : 'run';
      drawVoltyCharacter(ctx, heroX, heroY, width < 440 ? 0.88 : 1.05, voltyMood, sim.elapsed);

      // 7. Particles
      for (const p of sim.particles) {
        const alpha = 1 - p.life / p.maxLife;
        ctx.globalAlpha = Math.max(0, alpha);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      ctx.restore();
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // Pointer & Swipe Gesture handling on Canvas
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointerStartRef.current = { x: e.clientX, y: e.clientY };
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const start = pointerStartRef.current;
    pointerStartRef.current = null;
    if (!start) return;
    const dx = e.clientX - start.x;
    if (Math.abs(dx) > 26) {
      if (dx < 0) moveLeft();
      else moveRight();
      return;
    }

    // Tap left/right half OR tap lane directly when gate is approaching
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = e.clientX - rect.left;
    const sim = simRef.current;
    if (sim.phase === 'gate' && question.type !== 'numeric') {
      const clickedLane = Math.floor((relX / rect.width) * sim.laneCount);
      selectLaneDirect(clickedLane);
    } else if (relX < rect.width / 2) {
      moveLeft();
    } else {
      moveRight();
    }
  };

  const handleNumericFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const val = Number(numericInput);
    if (!Number.isFinite(val) || numericInput.trim() === '') return;
    onSubmitNumeric(val);
  };

  return (
    <div className="flex flex-col gap-sm w-full">
      {/* Compact Question Card above the track (outside playfield so >= 85% canvas unobstructed) */}
      <div className="bg-surface-container border border-surface-variant rounded-xl p-md shadow-sm flex flex-col gap-sm">
        <div className="flex flex-wrap items-center justify-between gap-sm">
          <div className="flex items-center gap-xs">
            <span className="rounded-full bg-primary text-on-primary px-md py-xs font-label text-label-sm tabular-nums">
              Q {questionIndex + 1} / {totalQuestions}
            </span>
            <span className="rounded-full bg-surface border border-surface-variant px-md py-xs font-label text-label-sm text-on-surface-variant">
              {question.topic}
            </span>
          </div>
          <div className="flex items-center gap-sm font-label text-label-sm tabular-nums">
            <span className="rounded-full bg-accent/20 text-on-surface px-md py-xs">
              Combo x{Math.max(1, combo)}
            </span>
            <span className="rounded-full bg-surface border border-surface-variant text-on-surface px-md py-xs">
              +{orbCoins} orbs
            </span>
          </div>
        </div>

        <h2 className="font-headline text-title-lg text-on-surface leading-snug">
          {question.stem}
        </h2>

        {question.type !== 'numeric' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-xs pt-xs">
            {question.options.slice(0, doorCount).map((opt, idx) => {
              const badge = DOOR_BADGES[idx] || DOOR_BADGES[0];
              const isChosen = feedbackState.selectedIndex === idx;
              const isCorrect = feedbackState.status !== 'none' && feedbackState.correctIndex === idx;
              return (
                <button
                  key={idx}
                  type="button"
                  disabled={paused || submitting || feedbackState.status !== 'none'}
                  onClick={() => selectLaneDirect(idx)}
                  className={`min-h-[44px] rounded-lg border px-md py-xs text-left flex items-center gap-sm text-body-sm transition-colors ${
                    isCorrect
                      ? 'border-accent bg-accent text-on-accent font-semibold'
                      : isChosen && feedbackState.status === 'wrong'
                        ? 'border-error bg-error/10 text-error font-semibold'
                        : 'border-surface-variant bg-surface text-on-surface hover:border-primary'
                  }`}
                >
                  <span className="w-7 h-7 rounded-full bg-primary text-on-primary font-headline text-label-sm inline-flex items-center justify-center shrink-0">
                    {badge.letter}
                  </span>
                  <span className="text-primary font-bold shrink-0" aria-hidden="true">
                    {badge.shape}
                  </span>
                  <span className="flex-1 leading-tight">{opt}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Playfield Canvas Container */}
      <div
        ref={containerRef}
        className="relative w-full h-[360px] sm:h-[420px] rounded-xl overflow-hidden border-2 border-primary shadow-md bg-primary select-none"
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          className="block w-full h-full touch-none cursor-pointer"
          aria-label="Volt Run interactive learning track"
        />

        {/* Minimal Pointer-Events-None HUD Corners (leaves >90% playfield unobstructed) */}
        <div className="pointer-events-none absolute top-sm inset-x-sm flex items-center justify-between">
          <span className="rounded-full bg-primary/80 border border-secondary/40 text-on-primary px-sm py-0.5 font-label text-label-sm">
            Zone {zone} {isBoss ? '· BOSS' : ''}
          </span>
          <span className="rounded-full bg-primary/80 border border-secondary/40 text-accent px-sm py-0.5 font-label text-label-sm">
            {question.type === 'numeric' ? 'Solve below' : 'Steer: ← → or Tap door'}
          </span>
        </div>

        {/* Numeric Input Bar for numeric questions */}
        {question.type === 'numeric' && feedbackState.status === 'none' && (
          <form
            onSubmit={handleNumericFormSubmit}
            className="absolute bottom-md inset-x-md bg-surface-container/95 border border-secondary rounded-xl p-sm flex flex-wrap items-center gap-sm shadow-lg"
          >
            <input
              type="number"
              step="any"
              value={numericInput}
              onChange={(e) => setNumericInput(e.target.value)}
              placeholder={`Enter number${question.numeric?.unit ? ` (${question.numeric.unit})` : ''}`}
              aria-label="Numeric answer"
              className="flex-1 min-w-[140px] min-h-[44px] rounded-lg border border-surface-variant bg-surface px-md text-body-md text-on-surface focus:border-primary focus:outline-none"
            />
            {question.numeric?.unit && (
              <span className="font-label text-label-md text-on-surface-variant px-xs">
                {question.numeric.unit}
              </span>
            )}
            <button
              type="submit"
              disabled={submitting || !numericInput.trim()}
              className="min-h-[44px] rounded-full bg-accent text-on-accent px-xl py-xs font-label text-label-lg disabled:opacity-50"
            >
              {submitting ? 'Checking...' : 'Check'}
            </button>
          </form>
        )}
      </div>

      {/* Accessible On-Screen Steer Controls for Mobile/One-Handed Play */}
      {question.type !== 'numeric' && (
        <div className="flex items-center justify-between gap-sm">
          <button
            type="button"
            onClick={moveLeft}
            disabled={paused || submitting || feedbackState.status !== 'none'}
            className="min-h-[44px] flex-1 rounded-full bg-surface-container border border-surface-variant text-on-surface font-label text-label-lg inline-flex items-center justify-center gap-xs hover:border-primary active:scale-95"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              arrow_back
            </span>
            <span>Move Left</span>
          </button>
          <button
            type="button"
            onClick={moveRight}
            disabled={paused || submitting || feedbackState.status !== 'none'}
            className="min-h-[44px] flex-1 rounded-full bg-surface-container border border-surface-variant text-on-surface font-label text-label-lg inline-flex items-center justify-center gap-xs hover:border-primary active:scale-95"
          >
            <span>Move Right</span>
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              arrow_forward
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
