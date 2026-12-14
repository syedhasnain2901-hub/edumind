import { useState } from 'react';
import { isSoundEnabled, setSoundEnabled } from '../../services/soundEffects';
import { SyllabusSourceBadge } from '../shared/SyllabusSourceBadge';
import { VoltySvg } from '../volty/VoltySvg';

interface LevelIntroModalProps {
  open: boolean;
  boardCode: string;
  grade: string;
  subject: string;
  levelNumber: number;
  hasInProgress: boolean;
  initialClassicMode: boolean;
  onClose: () => void;
  onPlay: (options: { classicMode: boolean; resumeSaved: boolean }) => void;
}

export function LevelIntroModal({
  open,
  boardCode,
  grade,
  subject,
  levelNumber,
  hasInProgress,
  initialClassicMode,
  onClose,
  onPlay,
}: LevelIntroModalProps) {
  const [classicMode, setClassicMode] = useState(initialClassicMode);
  const [soundOn, setSoundOn] = useState(() => isSoundEnabled());

  if (!open) return null;

  const isBoss = levelNumber % 10 === 0;
  const zone = Math.ceil(levelNumber / 10);
  const xpReward = isBoss ? 350 : 250;
  const coinReward = isBoss ? 40 : 15;

  const handleToggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    setSoundEnabled(next);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-primary/55 flex items-center justify-center p-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="level-intro-title"
    >
      <div className="w-full max-w-lg bg-surface-container border border-surface-variant rounded-xl shadow-xl overflow-hidden flex flex-col">
        {/* Indigo Hero Header */}
        <div className="bg-primary text-on-primary p-xl flex items-center justify-between gap-md">
          <div className="flex items-center gap-md min-w-0">
            <VoltySvg mood={isBoss ? 'wave' : 'idle'} size={56} className="shrink-0" />
            <div className="flex flex-col gap-xs min-w-0">
              <div className="flex flex-wrap items-center gap-xs">
                <span className="font-label text-label-sm text-secondary tracking-wider">
                  ZONE {zone} · LEVEL {levelNumber}
                </span>
                {isBoss && (
                  <span className="rounded-full bg-accent text-on-accent px-sm py-0.5 font-label text-label-sm">
                    BOSS LEVEL
                  </span>
                )}
              </div>
              <h2 id="level-intro-title" className="font-headline text-headline-md text-on-primary truncate">
                {isBoss ? `Zone ${zone} Boss Run` : `Volt Run · ${subject}`}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close level intro"
            className="touch-target rounded-full bg-on-primary/10 text-on-primary inline-flex items-center justify-center shrink-0 hover:bg-on-primary/20"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              close
            </span>
          </button>
        </div>

        {/* Body */}
        <div className="p-xl flex flex-col gap-lg">
          {/* Stats Strip */}
          <div className="grid grid-cols-3 gap-sm text-center">
            <div className="rounded-lg bg-surface border border-surface-variant p-sm">
              <p className="font-label text-label-sm text-on-surface-variant">Questions</p>
              <p className="font-headline text-title-lg text-on-surface tabular-nums">8</p>
            </div>
            <div className="rounded-lg bg-surface border border-surface-variant p-sm">
              <p className="font-label text-label-sm text-on-surface-variant">XP Reward</p>
              <p className="font-headline text-title-lg text-primary tabular-nums">+{xpReward}</p>
            </div>
            <div className="rounded-lg bg-surface border border-surface-variant p-sm">
              <p className="font-label text-label-sm text-on-surface-variant">Coins</p>
              <p className="font-headline text-title-lg text-on-surface tabular-nums">+{coinReward}+</p>
            </div>
          </div>

          {/* 3-line How-to-Play Card */}
          <div className="rounded-xl bg-surface border border-surface-variant p-md flex flex-col gap-xs">
            <p className="font-label text-label-sm text-primary uppercase tracking-wider">
              How to play Volt Run
            </p>
            <p className="text-body-sm text-on-surface">
              1. Steer VOLTY left/right (Arrow keys, A/D, swipe, or tap sides) to collect lime orbs.
            </p>
            <p className="text-body-sm text-on-surface">
              2. Read the question above the track and run through matching answer door A, B, C, or D.
            </p>
            <p className="text-body-sm text-on-surface">
              3. Score 70% or higher to unlock the next level{isBoss ? ' and defeat the Zone Boss' : ''}.
            </p>
          </div>

          {/* Toggles: Classic Mode & Sound */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm">
            <button
              type="button"
              onClick={() => setClassicMode((prev) => !prev)}
              aria-pressed={classicMode}
              className={`min-h-[48px] rounded-xl border px-md py-sm flex items-center justify-between gap-sm font-label text-label-lg transition-colors ${
                classicMode
                  ? 'border-primary bg-primary text-on-primary'
                  : 'border-surface-variant bg-surface text-on-surface hover:border-primary'
              }`}
            >
              <span>Classic mode</span>
              <span className="text-label-sm opacity-90">{classicMode ? 'ON' : 'OFF'}</span>
            </button>

            <button
              type="button"
              onClick={handleToggleSound}
              aria-pressed={soundOn}
              className={`min-h-[48px] rounded-xl border px-md py-sm flex items-center justify-between gap-sm font-label text-label-lg transition-colors ${
                soundOn
                  ? 'border-primary bg-primary text-on-primary'
                  : 'border-surface-variant bg-surface text-on-surface hover:border-primary'
              }`}
            >
              <span>Sound FX</span>
              <span className="text-label-sm opacity-90">{soundOn ? 'ON' : 'OFF'}</span>
            </button>
          </div>

          {/* Honesty Label */}
          <SyllabusSourceBadge
            boardCode={boardCode}
            grade={grade}
            subject={subject}
            compact
          />

          {/* Actions */}
          <div className="flex flex-wrap items-center justify-end gap-sm pt-xs">
            {hasInProgress && (
              <button
                type="button"
                onClick={() => onPlay({ classicMode, resumeSaved: true })}
                className="min-h-[44px] rounded-full border border-primary text-primary px-lg py-sm font-label text-label-lg hover:bg-primary/5"
              >
                Resume saved run
              </button>
            )}
            <button
              type="button"
              onClick={() => onPlay({ classicMode, resumeSaved: false })}
              className="min-h-[48px] flex-1 sm:flex-none rounded-full bg-accent text-on-accent px-2xl py-sm font-headline text-title-md shadow-sm transition-transform hover:-translate-y-0.5 active:scale-95"
            >
              {hasInProgress ? 'Play fresh' : 'Play'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
