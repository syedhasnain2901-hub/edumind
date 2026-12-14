const SOUND_PREF_KEY = 'edumind_sound_enabled';

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    audioCtx = new AudioCtx();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => undefined);
  }
  return audioCtx;
}

export function isSoundEnabled(): boolean {
  try {
    return localStorage.getItem(SOUND_PREF_KEY) === 'true';
  } catch {
    return false; // Off by default on first visit
  }
}

export function setSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_PREF_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore storage quota
  }
}

function playTone(
  freq: number,
  durationSec: number,
  type: OscillatorType = 'sine',
  gainPeak = 0.08,
  delaySec = 0,
): void {
  if (!isSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const start = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(gainPeak, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + durationSec + 0.02);
  } catch {
    // WebAudio blocked or unsupported
  }
}

export function playLaneSwitch(): void {
  playTone(340, 0.06, 'triangle', 0.05);
}

export function playOrbCollect(): void {
  playTone(660, 0.08, 'sine', 0.06, 0);
  playTone(880, 0.1, 'sine', 0.06, 0.05);
}

export function playCorrectGate(): void {
  playTone(523.25, 0.12, 'triangle', 0.08, 0);
  playTone(659.25, 0.12, 'triangle', 0.08, 0.08);
  playTone(783.99, 0.22, 'triangle', 0.09, 0.16);
}

export function playWrongGate(): void {
  playTone(220, 0.16, 'sawtooth', 0.05, 0);
  playTone(174.61, 0.22, 'sawtooth', 0.05, 0.12);
}

export function playBossHit(): void {
  playTone(150, 0.12, 'square', 0.07, 0);
  playTone(95, 0.18, 'sawtooth', 0.06, 0.05);
}

export function playLevelComplete(passed: boolean): void {
  if (passed) {
    playTone(523.25, 0.12, 'triangle', 0.08, 0);
    playTone(659.25, 0.12, 'triangle', 0.08, 0.1);
    playTone(783.99, 0.12, 'triangle', 0.08, 0.2);
    playTone(1046.5, 0.3, 'triangle', 0.1, 0.3);
  } else {
    playTone(392.0, 0.16, 'sine', 0.06, 0);
    playTone(349.23, 0.25, 'sine', 0.06, 0.15);
  }
}
