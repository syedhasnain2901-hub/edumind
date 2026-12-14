export type VoltyMood = 'idle' | 'wave' | 'think' | 'talk' | 'happy' | 'sad';

export type VoltyEvent =
  | 'OPEN_PANEL'
  | 'GREET'
  | 'START_THINKING'
  | 'START_TALKING'
  | 'CELEBRATE'
  | 'ENCOURAGE'
  | 'RESET';

export function nextVoltyMood(current: VoltyMood, event: VoltyEvent): VoltyMood {
  switch (event) {
    case 'OPEN_PANEL':
      return current === 'idle' ? 'wave' : current;
    case 'GREET':
      return 'wave';
    case 'START_THINKING':
      return 'think';
    case 'START_TALKING':
      return 'talk';
    case 'CELEBRATE':
      return 'happy';
    case 'ENCOURAGE':
      return 'sad';
    case 'RESET':
    default:
      return 'idle';
  }
}
