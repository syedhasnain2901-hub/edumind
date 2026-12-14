export const APP_NAME = 'EduMind AI';
export const ADMIN_EMAIL = 'syedhasnainmehdi2901@gmail.com';
export const ADMIN_EMAILS = [
  'syedhasnainmehdi2901@gmail.com',
  'syedhasnain2901@gmail.com',
] as const;

export const MAX_FILE_MB = 20;
export const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;
export const MAX_PAGES = 100;
export const MAX_MATERIALS = 10;
export const MIN_RETRIEVAL_SIMILARITY = 0.65;
export const DAILY_GOAL_MINUTES = 20;

export const MODEL_NAME = 'gemini-4-hydrogen';

export const GRADES = ['6', '7', '8', '9', '10', '11', '12'] as const;
export type GradeOption = (typeof GRADES)[number];

export const STUDY_LEVELS = [
  'School',
  'College',
  'University',
  'Competitive exam',
] as const;
export type StudyLevelOption = (typeof STUDY_LEVELS)[number];

export const PREFERRED_STUDY_TIMES = [
  'Morning',
  'Afternoon',
  'Evening',
  'Night',
] as const;
export type PreferredStudyTime = (typeof PREFERRED_STUDY_TIMES)[number];

export const DAILY_GOAL_OPTIONS = [10, 20, 30] as const;
export type DailyGoalOption = (typeof DAILY_GOAL_OPTIONS)[number];

export const ONBOARDING_SUBJECTS = [
  'Physics',
  'Chemistry',
  'Biology',
  'Maths',
  'Computer Science',
  'English',
  'Urdu',
  'Pakistan Studies',
  'Islamiyat',
  'Other',
] as const;

export interface BoardInfo {
  code: string;
  name: string;
  region: string;
}

export const PAKISTAN_BOARDS: BoardInfo[] = [
  { code: 'FBISE', name: 'Federal Board (FBISE)', region: 'Islamabad' },
  { code: 'BISE-LHR', name: 'Lahore Board (BISE Lahore)', region: 'Punjab' },
  { code: 'BISE-RWP', name: 'Rawalpindi Board (BISE RWP)', region: 'Punjab' },
  { code: 'BISE-MLT', name: 'Multan Board (BISE Multan)', region: 'Punjab' },
  { code: 'BSEK-KHI', name: 'Karachi Board (BSEK / BIEK)', region: 'Sindh' },
  { code: 'BISE-PSH', name: 'Peshawar Board (BISE Peshawar)', region: 'KP' },
  { code: 'BISE-QTA', name: 'Quetta Board (BISE Balochistan)', region: 'Balochistan' },
  { code: 'AKU-EB', name: 'Aga Khan Board (AKU-EB)', region: 'National' },
];

export const CORE_SUBJECTS = [
  'Physics',
  'Chemistry',
  'Biology',
  'Mathematics',
  'Computer Science',
  'English',
  'Urdu',
  'Pakistan Studies',
  'Islamiyat',
] as const;
