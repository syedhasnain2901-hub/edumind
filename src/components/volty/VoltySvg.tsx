import type { VoltyMood } from './VoltyMachine';

interface VoltySvgProps {
  mood?: VoltyMood;
  size?: number;
  className?: string;
  label?: string;
}

export function VoltySvg({
  mood = 'idle',
  size = 80,
  className = '',
  label = `VOLTY ${mood}`,
}: VoltySvgProps) {
  if (mood === 'wave') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 80 80"
        fill="none"
        className={className}
        aria-label={label}
      >
        <line x1="40" y1="15" x2="40" y2="9" stroke="#2A2259" strokeWidth="2.5" strokeLinecap="round" />
        <circle cx="40" cy="7" r="4" fill="#B8EE45" stroke="#2A2259" strokeWidth="2" />
        <rect x="20" y="15" width="40" height="30" rx="10" fill="#FFFFFF" stroke="#AB97FF" strokeWidth="2.5" />
        <rect x="25" y="21" width="30" height="18" rx="6" fill="#2A2259" />
        <ellipse cx="34" cy="28.5" rx="2.8" ry="3.8" fill="#B8EE45" />
        <ellipse cx="46" cy="28.5" rx="2.8" ry="3.8" fill="#B8EE45" />
        <path d="M35 34.5C37 36.8 43 36.8 45 34.5" stroke="#B8EE45" strokeWidth="2" strokeLinecap="round" />
        <rect x="27" y="47" width="26" height="20" rx="8" fill="#FFFFFF" stroke="#AB97FF" strokeWidth="2.5" />
        <circle cx="40" cy="57" r="3.5" fill="#AB97FF" />
        <circle cx="19" cy="56" r="5" fill="#AB97FF" stroke="#2A2259" strokeWidth="2" />
        <g className="anim-wave">
          <circle cx="63" cy="36" r="5.5" fill="#AB97FF" stroke="#2A2259" strokeWidth="2" />
        </g>
      </svg>
    );
  }

  if (mood === 'think') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 80 80"
        fill="none"
        className={className}
        aria-label={label}
      >
        <g className="anim-spin">
          <line x1="40" y1="15" x2="40" y2="9" stroke="#2A2259" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="40" cy="7" r="4" fill="#B8EE45" stroke="#2A2259" strokeWidth="2" />
        </g>
        <circle className="anim-dot-1" cx="62" cy="18" r="2.2" fill="#AB97FF" />
        <circle className="anim-dot-2" cx="67" cy="13" r="2.6" fill="#AB97FF" />
        <circle className="anim-dot-3" cx="72" cy="8" r="3" fill="#B8EE45" stroke="#2A2259" strokeWidth="1.2" />
        <rect x="20" y="15" width="40" height="30" rx="10" fill="#FFFFFF" stroke="#AB97FF" strokeWidth="2.5" />
        <rect x="25" y="21" width="30" height="18" rx="6" fill="#2A2259" />
        <ellipse cx="32.5" cy="27" rx="2.6" ry="3.4" fill="#B8EE45" />
        <ellipse cx="44.5" cy="27" rx="2.6" ry="3.4" fill="#B8EE45" />
        <path d="M35 34.5H43" stroke="#B8EE45" strokeWidth="2" strokeLinecap="round" />
        <rect x="27" y="47" width="26" height="20" rx="8" fill="#FFFFFF" stroke="#AB97FF" strokeWidth="2.5" />
        <circle cx="40" cy="57" r="3.5" fill="#AB97FF" />
        <circle cx="24" cy="48" r="5" fill="#AB97FF" stroke="#2A2259" strokeWidth="2" />
        <circle cx="61" cy="56" r="5" fill="#AB97FF" stroke="#2A2259" strokeWidth="2" />
      </svg>
    );
  }

  if (mood === 'talk') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 80 80"
        fill="none"
        className={className}
        aria-label={label}
      >
        <line x1="40" y1="15" x2="40" y2="9" stroke="#2A2259" strokeWidth="2.5" strokeLinecap="round" />
        <circle cx="40" cy="7" r="4" fill="#B8EE45" stroke="#2A2259" strokeWidth="2" />
        <rect x="20" y="15" width="40" height="30" rx="10" fill="#FFFFFF" stroke="#AB97FF" strokeWidth="2.5" />
        <rect x="25" y="21" width="30" height="18" rx="6" fill="#2A2259" />
        <ellipse cx="34" cy="27.5" rx="2.8" ry="3.8" fill="#B8EE45" />
        <ellipse cx="46" cy="27.5" rx="2.8" ry="3.8" fill="#B8EE45" />
        <ellipse className="anim-talk" cx="40" cy="34.5" rx="4.2" ry="2.8" fill="#B8EE45" />
        <rect x="27" y="47" width="26" height="20" rx="8" fill="#FFFFFF" stroke="#AB97FF" strokeWidth="2.5" />
        <circle cx="40" cy="57" r="3.5" fill="#AB97FF" />
        <circle cx="19" cy="54" r="5" fill="#AB97FF" stroke="#2A2259" strokeWidth="2" />
        <circle cx="61" cy="54" r="5" fill="#AB97FF" stroke="#2A2259" strokeWidth="2" />
      </svg>
    );
  }

  if (mood === 'happy') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 80 80"
        fill="none"
        className={`anim-jump ${className}`}
        aria-label={label}
      >
        <line x1="40" y1="15" x2="40" y2="9" stroke="#2A2259" strokeWidth="2.5" strokeLinecap="round" />
        <circle cx="40" cy="7" r="4" fill="#B8EE45" stroke="#2A2259" strokeWidth="2" />
        <rect x="20" y="15" width="40" height="30" rx="10" fill="#FFFFFF" stroke="#AB97FF" strokeWidth="2.5" />
        <rect x="25" y="21" width="30" height="18" rx="6" fill="#2A2259" />
        <path d="M31 28.5C32.2 26.2 35.8 26.2 37 28.5" stroke="#B8EE45" strokeWidth="2.4" strokeLinecap="round" />
        <path d="M43 28.5C44.2 26.2 47.8 26.2 49 28.5" stroke="#B8EE45" strokeWidth="2.4" strokeLinecap="round" />
        <path d="M34.5 33.5C36.5 36.8 43.5 36.8 45.5 33.5" stroke="#B8EE45" strokeWidth="2.2" strokeLinecap="round" />
        <rect x="27" y="47" width="26" height="20" rx="8" fill="#FFFFFF" stroke="#AB97FF" strokeWidth="2.5" />
        <circle cx="40" cy="57" r="3.5" fill="#AB97FF" />
        <circle cx="18" cy="40" r="5" fill="#AB97FF" stroke="#2A2259" strokeWidth="2" />
        <circle cx="62" cy="40" r="5" fill="#AB97FF" stroke="#2A2259" strokeWidth="2" />
      </svg>
    );
  }

  if (mood === 'sad') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 80 80"
        fill="none"
        className={className}
        aria-label={label}
      >
        <line x1="40" y1="15" x2="40" y2="9" stroke="#2A2259" strokeWidth="2.5" strokeLinecap="round" />
        <circle cx="40" cy="7" r="4" fill="#B8EE45" stroke="#2A2259" strokeWidth="2" />
        <rect x="20" y="15" width="40" height="30" rx="10" fill="#FFFFFF" stroke="#AB97FF" strokeWidth="2.5" />
        <rect x="25" y="21" width="30" height="18" rx="6" fill="#2A2259" />
        <ellipse cx="34" cy="28.5" rx="2.6" ry="3.2" fill="#B8EE45" />
        <ellipse cx="46" cy="28.5" rx="2.6" ry="3.2" fill="#B8EE45" />
        <path d="M35.5 36.2C37 34.2 43 34.2 44.5 36.2" stroke="#B8EE45" strokeWidth="2" strokeLinecap="round" />
        <rect x="27" y="47" width="26" height="20" rx="8" fill="#FFFFFF" stroke="#AB97FF" strokeWidth="2.5" />
        <circle cx="40" cy="57" r="3.5" fill="#AB97FF" />
        <circle cx="19" cy="60" r="5" fill="#AB97FF" stroke="#2A2259" strokeWidth="2" />
        <circle cx="61" cy="60" r="5" fill="#AB97FF" stroke="#2A2259" strokeWidth="2" />
      </svg>
    );
  }

  // Default: idle
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 80 80"
      fill="none"
      className={`anim-float ${className}`}
      aria-label={label}
    >
      <line x1="40" y1="15" x2="40" y2="9" stroke="#2A2259" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="40" cy="7" r="4" fill="#B8EE45" stroke="#2A2259" strokeWidth="2" />
      <rect x="20" y="15" width="40" height="30" rx="10" fill="#FFFFFF" stroke="#AB97FF" strokeWidth="2.5" />
      <rect x="25" y="21" width="30" height="18" rx="6" fill="#2A2259" />
      <ellipse className="anim-blink" cx="34" cy="28.5" rx="2.8" ry="3.8" fill="#B8EE45" />
      <ellipse className="anim-blink" cx="46" cy="28.5" rx="2.8" ry="3.8" fill="#B8EE45" />
      <path d="M35.5 34.5C37 36.2 43 36.2 44.5 34.5" stroke="#B8EE45" strokeWidth="2" strokeLinecap="round" />
      <rect x="27" y="47" width="26" height="20" rx="8" fill="#FFFFFF" stroke="#AB97FF" strokeWidth="2.5" />
      <circle cx="40" cy="57" r="3.5" fill="#AB97FF" />
      <circle cx="19" cy="56" r="5" fill="#AB97FF" stroke="#2A2259" strokeWidth="2" />
      <circle cx="61" cy="56" r="5" fill="#AB97FF" stroke="#2A2259" strokeWidth="2" />
    </svg>
  );
}
