import fs from 'node:fs';
import path from 'node:path';

export const REWARD_RULES = {
  XP_PER_CORRECT: 10,
  XP_SPEED_BONUS: 5,
  XP_PER_COMBO_STEP: 2,
  XP_COMBO_CAP: 10,
  XP_LEVEL_PASS_FIRST_TIME: 80,
  COINS_LEVEL_PASS_FIRST_TIME: 20,
  PASS_THRESHOLD_PCT: 70,
  REPLAY_MULTIPLIER: 0.25,
  DAILY_XP_CAP: 1500,
  HINT_COST_COINS: 5,
  QUICK_QUIZ_QUESTION_COUNT: 10,
  QUICK_QUIZ_TIME_LIMIT_MS: 15_000,
  JOURNEY_QUESTION_TIME_LIMIT_MS: 30_000,
  INSIGHTS_MIN_ATTEMPTS: 5,
  INSIGHTS_WEAK_THRESHOLD: 0.6,
  SPACED_REPETITION_DAYS: [1, 3, 7, 14] as const,
} as const;

export interface AchievementDefinition {
  code:
    | 'first_level'
    | 'streak_3'
    | 'perfect_score'
    | 'zone_1'
    | 'quick_thinker'
    | 'hint_free'
    | 'streak_7'
    | 'zone_5';
  title: string;
  rule: string;
}

export const ACHIEVEMENT_DEFINITIONS: readonly AchievementDefinition[] = [
  {
    code: 'first_level',
    title: 'First Level',
    rule: 'Pass any Journey level with 70% or higher.',
  },
  {
    code: 'streak_3',
    title: '3-Day Streak',
    rule: 'Complete a level or quiz on 3 consecutive local days.',
  },
  {
    code: 'perfect_score',
    title: 'Perfect Score',
    rule: 'Score 100% in any Journey level or Quick Quiz.',
  },
  {
    code: 'zone_1',
    title: 'Zone 1 Cleared',
    rule: 'Pass all Levels 1 to 10 in any subject.',
  },
  {
    code: 'quick_thinker',
    title: 'Quick Thinker',
    rule: 'Pass a Quick Quiz (70%+) averaging under 10s per question.',
  },
  {
    code: 'hint_free',
    title: 'Hint-free Level',
    rule: 'Pass a Journey level using 0 hints.',
  },
  {
    code: 'streak_7',
    title: '7-Day Streak',
    rule: 'Complete a level or quiz on 7 consecutive local days.',
  },
  {
    code: 'zone_5',
    title: 'Zone 5 Master',
    rule: 'Pass all Levels 41 to 50 in any subject.',
  },
] as const;

export interface AnswerTimingInput {
  isCorrect: boolean;
  elapsedMs: number;
  allowedTimeMs: number;
}

export interface CalculateRewardsInput {
  answers: AnswerTimingInput[];
  isJourneyLevel: boolean;
  isReplay: boolean;
  dailyXpUsedBefore: number;
}

export interface CalculatedRewardsResult {
  correctCount: number;
  totalCount: number;
  scorePct: number;
  passed: boolean;
  baseAnswerXp: number;
  speedBonusXp: number;
  comboBonusXp: number;
  levelPassXp: number;
  rawXp: number;
  rawCoins: number;
  isReplay: boolean;
  xpBeforeCap: number;
  xpAwarded: number;
  coinsAwarded: number;
  dailyXpUsedAfter: number;
  dailyXpCap: number;
  dailyCapReached: boolean;
  speedBonusCount: number;
  maxComboReached: number;
}

/**
 * ONE authoritative rules function for ALL EduMind AI XP and Coin calculations.
 * Rejects AI-decided or client-supplied scores by design.
 */
export function calculateAttemptRewards(input: CalculateRewardsInput): CalculatedRewardsResult {
  const answers = Array.isArray(input.answers) ? input.answers : [];
  const totalCount = Math.max(1, answers.length);

  let correctCount = 0;
  let comboStep = 0;
  let maxComboReached = 0;
  let baseAnswerXp = 0;
  let speedBonusXp = 0;
  let speedBonusCount = 0;
  let comboBonusXp = 0;

  for (const ans of answers) {
    if (ans.isCorrect) {
      correctCount += 1;
      comboStep += 1;
      if (comboStep > maxComboReached) maxComboReached = comboStep;

      baseAnswerXp += REWARD_RULES.XP_PER_CORRECT;

      const allowed = Number.isFinite(ans.allowedTimeMs) && ans.allowedTimeMs > 0
        ? ans.allowedTimeMs
        : REWARD_RULES.JOURNEY_QUESTION_TIME_LIMIT_MS;
      const elapsed = Number.isFinite(ans.elapsedMs) && ans.elapsedMs >= 0 ? ans.elapsedMs : allowed;
      if (elapsed < allowed / 2) {
        speedBonusXp += REWARD_RULES.XP_SPEED_BONUS;
        speedBonusCount += 1;
      }

      comboBonusXp += Math.min(
        REWARD_RULES.XP_COMBO_CAP,
        comboStep * REWARD_RULES.XP_PER_COMBO_STEP,
      );
    } else {
      comboStep = 0;
    }
  }

  const scorePct = Math.round((correctCount / totalCount) * 100);
  const passed = scorePct >= REWARD_RULES.PASS_THRESHOLD_PCT;

  const levelPassXp = input.isJourneyLevel && passed ? REWARD_RULES.XP_LEVEL_PASS_FIRST_TIME : 0;
  const levelPassCoins =
    input.isJourneyLevel && passed ? REWARD_RULES.COINS_LEVEL_PASS_FIRST_TIME : 0;

  const rawXp = baseAnswerXp + speedBonusXp + comboBonusXp + levelPassXp;
  const rawCoins = levelPassCoins;

  const xpBeforeCap = input.isReplay ? Math.round(rawXp * REWARD_RULES.REPLAY_MULTIPLIER) : rawXp;
  const coinsAwarded = input.isReplay
    ? Math.round(rawCoins * REWARD_RULES.REPLAY_MULTIPLIER)
    : rawCoins;

  const safeDailyUsed = Math.max(0, Math.floor(input.dailyXpUsedBefore || 0));
  const remainingDaily = Math.max(0, REWARD_RULES.DAILY_XP_CAP - safeDailyUsed);
  const xpAwarded = Math.min(xpBeforeCap, remainingDaily);
  const dailyXpUsedAfter = safeDailyUsed + xpAwarded;
  const dailyCapReached = xpAwarded < xpBeforeCap || dailyXpUsedAfter >= REWARD_RULES.DAILY_XP_CAP;

  return {
    correctCount,
    totalCount,
    scorePct,
    passed,
    baseAnswerXp,
    speedBonusXp,
    comboBonusXp,
    levelPassXp,
    rawXp,
    rawCoins,
    isReplay: input.isReplay,
    xpBeforeCap,
    xpAwarded,
    coinsAwarded,
    dailyXpUsedAfter,
    dailyXpCap: REWARD_RULES.DAILY_XP_CAP,
    dailyCapReached,
    speedBonusCount,
    maxComboReached,
  };
}

export interface TopicInsightRecord {
  topic: string;
  source: 'journey' | 'uploads';
  attempts: number;
  correct: number;
  lastAttemptAt: string;
  repStage: number; // 0..3 -> [1, 3, 7, 14] days
  intervalDays: number;
  nextReviewAt: string;
  subject?: string;
  board?: string;
  grade?: string;
  materialId?: string;
  materialTitle?: string;
}

export interface ClaimedAttemptRecord {
  idempotencyKey: string;
  mode: 'journey' | 'quick-quiz' | 'skill-check';
  localDate: string;
  claimedAt: string;
  rewards: CalculatedRewardsResult;
  newlyUnlockedAchievements: string[];
  streakAfter: number;
  stars: number;
  unlockedNextLevel: boolean;
}

export interface UserRewardsState {
  uid: string;
  displayName: string;
  board: string;
  grade: string;
  leaderboardOptIn: boolean;
  dailyGoalMinutes: number;
  friendCode: string;
  xp: number;
  coins: number;
  streak: number;
  bestStreak: number;
  lastActivityDate: string;
  hintsUsed: number;
  totalCorrect: number;
  totalQuestions: number;
  levelsCompleted: number;
  dailyXpByDate: Record<string, number>;
  activeMinutesByDate: Record<string, number>;
  passedLevelsBySubject: Record<string, number[]>;
  achievements: Record<string, { code: string; title: string; rule: string; unlockedAt: string }>;
  claimedAttempts: Record<string, ClaimedAttemptRecord>;
  journeyTopics: Record<string, TopicInsightRecord>;
  uploadTopics: Record<string, TopicInsightRecord>;
}

export interface FriendRequestRecord {
  id: string;
  fromUid: string;
  toUid: string;
  status: 'pending' | 'accepted' | 'declined';
  createdAt: string;
  updatedAt: string;
}

interface RewardsStoreData {
  users: Record<string, UserRewardsState>;
  friendRequests: Record<string, FriendRequestRecord>;
}

const DATA_DIR = path.resolve(process.cwd(), 'server', '.data');
const STORE_PATH = path.join(DATA_DIR, 'rewards-store.json');

let storeCache: RewardsStoreData | null = null;

function ensureStoreLoaded(): RewardsStoreData {
  if (storeCache) return storeCache;
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<RewardsStoreData>;
      storeCache = {
        users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
        friendRequests:
          parsed.friendRequests && typeof parsed.friendRequests === 'object'
            ? parsed.friendRequests
            : {},
      };
      return storeCache;
    }
  } catch {
    // start clean if file unreadable
  }
  storeCache = { users: {}, friendRequests: {} };
  return storeCache;
}

function persistStore(): void {
  const data = ensureStoreLoaded();
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmpPath = `${STORE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmpPath, STORE_PATH);
  } catch (err) {
    console.error('Failed to persist rewards store:', err);
  }
}

export function resetRewardsStoreForTests(): void {
  storeCache = { users: {}, friendRequests: {} };
  try {
    if (fs.existsSync(STORE_PATH)) {
      fs.unlinkSync(STORE_PATH);
    }
  } catch {
    // ignore
  }
}

function generateFriendCode(uid: string, existingCodes: Set<string>): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let hash = 2166136261;
  for (let i = 0; i < uid.length; i++) {
    hash ^= uid.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  for (let attempt = 0; attempt < 25; attempt++) {
    let seed = (hash >>> 0) + attempt * 7919;
    let code = 'EM-';
    for (let j = 0; j < 6; j++) {
      code += alphabet[seed % alphabet.length];
      seed = Math.floor(seed / alphabet.length) + (j + 1) * 131;
    }
    if (!existingCodes.has(code)) return code;
  }
  return `EM-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

export function getOrCreateUserRewards(uid: string): UserRewardsState {
  const store = ensureStoreLoaded();
  if (!store.users[uid]) {
    const existingCodes = new Set(Object.values(store.users).map((u) => u.friendCode));
    store.users[uid] = {
      uid,
      displayName: '',
      board: '',
      grade: '',
      leaderboardOptIn: false,
      dailyGoalMinutes: 20,
      friendCode: generateFriendCode(uid, existingCodes),
      xp: 0,
      coins: 0,
      streak: 0,
      bestStreak: 0,
      lastActivityDate: '',
      hintsUsed: 0,
      totalCorrect: 0,
      totalQuestions: 0,
      levelsCompleted: 0,
      dailyXpByDate: {},
      activeMinutesByDate: {},
      passedLevelsBySubject: {},
      achievements: {},
      claimedAttempts: {},
      journeyTopics: {},
      uploadTopics: {},
    };
    persistStore();
  }
  return store.users[uid];
}

export function normalizeLocalDate(raw?: string): string {
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    return raw.trim();
  }
  return new Date().toISOString().slice(0, 10);
}

function getPreviousDate(yyyyMmDd: string): string {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

export function computeEffectiveStreak(
  lastActivityDate: string,
  storedStreak: number,
  todayDate: string,
): number {
  if (!lastActivityDate || storedStreak <= 0) return 0;
  if (lastActivityDate === todayDate) return storedStreak;
  if (lastActivityDate === getPreviousDate(todayDate)) return storedStreak;
  return 0;
}

function updateStreakForActivity(user: UserRewardsState, localDate: string): number {
  if (!user.lastActivityDate) {
    user.streak = 1;
  } else if (user.lastActivityDate === localDate) {
    user.streak = Math.max(1, user.streak);
  } else if (user.lastActivityDate === getPreviousDate(localDate)) {
    user.streak = Math.max(1, user.streak) + 1;
  } else if (localDate > user.lastActivityDate) {
    user.streak = 1;
  }
  if (!user.lastActivityDate || localDate >= user.lastActivityDate) {
    user.lastActivityDate = localDate;
  }
  if (user.streak > user.bestStreak) {
    user.bestStreak = user.streak;
  }
  return user.streak;
}

function makeSubjectKey(board: string, grade: string | number, subject: string): string {
  return `${String(board || 'FBISE').trim().toUpperCase()}::${String(grade || '9').trim()}::${String(subject || 'Physics').trim().toLowerCase()}`;
}

export function isJourneyLevelAlreadyPassed(
  uid: string,
  board: string,
  grade: string | number,
  subject: string,
  levelNumber: number,
): boolean {
  const user = getOrCreateUserRewards(uid);
  const key = makeSubjectKey(board, grade, subject);
  const levels = user.passedLevelsBySubject[key] || [];
  return levels.includes(levelNumber);
}

function evaluateAchievements(
  user: UserRewardsState,
  context: {
    mode: 'journey' | 'quick-quiz' | 'skill-check';
    passed: boolean;
    scorePct: number;
    hintsUsedCount: number;
    avgElapsedMs: number;
  },
): string[] {
  const nowIso = new Date().toISOString();
  const newlyUnlocked: string[] = [];

  const grant = (code: AchievementDefinition['code']) => {
    if (user.achievements[code]) return;
    const def = ACHIEVEMENT_DEFINITIONS.find((d) => d.code === code);
    if (!def) return;
    user.achievements[code] = {
      code: def.code,
      title: def.title,
      rule: def.rule,
      unlockedAt: nowIso,
    };
    newlyUnlocked.push(code);
  };

  const allPassedSubjectArrays = Object.values(user.passedLevelsBySubject);
  const hasPassedAnyLevel = allPassedSubjectArrays.some((arr) => arr.length > 0);
  if (hasPassedAnyLevel || (context.mode === 'journey' && context.passed)) {
    grant('first_level');
  }

  if (user.streak >= 3) grant('streak_3');
  if (user.streak >= 7) grant('streak_7');

  if (
    context.scorePct >= 100 &&
    (context.mode === 'journey' || context.mode === 'quick-quiz')
  ) {
    grant('perfect_score');
  }

  if (context.mode === 'journey' && context.passed && context.hintsUsedCount === 0) {
    grant('hint_free');
  }

  if (
    context.mode === 'quick-quiz' &&
    context.passed &&
    context.avgElapsedMs > 0 &&
    context.avgElapsedMs < 10_000
  ) {
    grant('quick_thinker');
  }

  for (const passedLevels of allPassedSubjectArrays) {
    const set = new Set(passedLevels);
    let zone1All = true;
    for (let l = 1; l <= 10; l++) {
      if (!set.has(l)) {
        zone1All = false;
        break;
      }
    }
    if (zone1All) grant('zone_1');

    let zone5All = true;
    for (let l = 41; l <= 50; l++) {
      if (!set.has(l)) {
        zone5All = false;
        break;
      }
    }
    if (zone5All) grant('zone_5');
  }

  return newlyUnlocked;
}

export function computeSmoothedAccuracy(correct: number, attempts: number): number {
  return (correct + 2) / (attempts + 4);
}

function recordTopicOutcomes(
  targetMap: Record<string, TopicInsightRecord>,
  source: 'journey' | 'uploads',
  outcomes: Array<{
    topic: string;
    isCorrect: boolean;
    subject?: string;
    board?: string;
    grade?: string;
    materialId?: string;
    materialTitle?: string;
  }>,
): void {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  for (const item of outcomes) {
    const cleanTopic = String(item.topic || '').trim();
    if (!cleanTopic) continue;
    const key = cleanTopic.toLowerCase();

    const prev = targetMap[key];
    const nextAttempts = (prev?.attempts ?? 0) + 1;
    const nextCorrect = (prev?.correct ?? 0) + (item.isCorrect ? 1 : 0);
    const smoothed = computeSmoothedAccuracy(nextCorrect, nextAttempts);

    let nextStage = prev?.repStage ?? 0;
    if (smoothed < REWARD_RULES.INSIGHTS_WEAK_THRESHOLD || !item.isCorrect) {
      nextStage = 0;
    } else {
      nextStage = Math.min(REWARD_RULES.SPACED_REPETITION_DAYS.length - 1, nextStage + 1);
    }

    const intervalDays = REWARD_RULES.SPACED_REPETITION_DAYS[nextStage];
    const nextReviewAt = new Date(now + intervalDays * 86_400_000).toISOString();

    targetMap[key] = {
      topic: prev?.topic || cleanTopic,
      source,
      attempts: nextAttempts,
      correct: nextCorrect,
      lastAttemptAt: nowIso,
      repStage: nextStage,
      intervalDays,
      nextReviewAt,
      subject: item.subject || prev?.subject,
      board: item.board || prev?.board,
      grade: item.grade || prev?.grade,
      materialId: item.materialId || prev?.materialId,
      materialTitle: item.materialTitle || prev?.materialTitle,
    };
  }
}

export interface FinalizeSessionRewardsParams {
  uid: string;
  idempotencyKey: string;
  mode: 'journey' | 'quick-quiz' | 'skill-check';
  board: string;
  grade: string | number;
  subject: string;
  levelNumber: number;
  answers: AnswerTimingInput[];
  topicOutcomes: Array<{ topic: string; isCorrect: boolean }>;
  hintsUsedCount: number;
  localDate?: string;
  elapsedMinutes?: number;
}

export interface FinalizeSessionRewardsResponse {
  alreadyAwarded: boolean;
  idempotencyKey: string;
  rewards: CalculatedRewardsResult;
  newlyUnlockedAchievements: string[];
  streak: number;
  stars: number;
  unlockedNextLevel: boolean;
  userTotals: {
    xp: number;
    coins: number;
    streak: number;
    levelsCompleted: number;
    accuracyPct: number;
    hintsUsed: number;
  };
}

export function finalizeSessionRewards(
  params: FinalizeSessionRewardsParams,
): FinalizeSessionRewardsResponse {
  const user = getOrCreateUserRewards(params.uid);
  const existingClaim = user.claimedAttempts[params.idempotencyKey];

  if (existingClaim) {
    const accuracyPct =
      user.totalQuestions > 0
        ? Math.round((user.totalCorrect / user.totalQuestions) * 100)
        : 0;
    return {
      alreadyAwarded: true,
      idempotencyKey: params.idempotencyKey,
      rewards: existingClaim.rewards,
      newlyUnlockedAchievements: existingClaim.newlyUnlockedAchievements,
      streak: existingClaim.streakAfter,
      stars: existingClaim.stars,
      unlockedNextLevel: existingClaim.unlockedNextLevel,
      userTotals: {
        xp: user.xp,
        coins: user.coins,
        streak: user.streak,
        levelsCompleted: user.levelsCompleted,
        accuracyPct,
        hintsUsed: user.hintsUsed,
      },
    };
  }

  const localDate = normalizeLocalDate(params.localDate);
  const isJourneyLevel = params.mode === 'journey' && params.levelNumber >= 1;
  const alreadyPassed = isJourneyLevel
    ? isJourneyLevelAlreadyPassed(
        params.uid,
        params.board,
        params.grade,
        params.subject,
        params.levelNumber,
      )
    : false;

  const dailyXpUsedBefore = user.dailyXpByDate[localDate] || 0;
  const rewards = calculateAttemptRewards({
    answers: params.answers,
    isJourneyLevel,
    isReplay: alreadyPassed,
    dailyXpUsedBefore,
  });

  // Update XP, coins & daily cap counters
  user.xp += rewards.xpAwarded;
  user.coins += rewards.coinsAwarded;
  user.dailyXpByDate[localDate] = rewards.dailyXpUsedAfter;

  const mins = Math.max(1, Math.min(120, Math.round(params.elapsedMinutes || 2)));
  user.activeMinutesByDate[localDate] = (user.activeMinutesByDate[localDate] || 0) + mins;

  user.totalCorrect += rewards.correctCount;
  user.totalQuestions += rewards.totalCount;

  // Track passed levels per subject
  let unlockedNextLevel = false;
  if (isJourneyLevel && rewards.passed) {
    const subjectKey = makeSubjectKey(params.board, params.grade, params.subject);
    const prevLevels = new Set(user.passedLevelsBySubject[subjectKey] || []);
    if (!prevLevels.has(params.levelNumber)) {
      prevLevels.add(params.levelNumber);
      user.passedLevelsBySubject[subjectKey] = Array.from(prevLevels).sort((a, b) => a - b);
      user.levelsCompleted += 1;
      if (params.levelNumber < 50) unlockedNextLevel = true;
    }
  }

  // Update streak for any completed Journey level or Quick Quiz (not incomplete)
  const streakAfter = updateStreakForActivity(user, localDate);

  // Record Journey / Quick Quiz syllabus topic insights separately from upload topics
  recordTopicOutcomes(
    user.journeyTopics,
    'journey',
    params.topicOutcomes.map((t) => ({
      topic: t.topic,
      isCorrect: t.isCorrect,
      subject: params.subject,
      board: params.board,
      grade: String(params.grade),
    })),
  );

  const avgElapsedMs =
    params.answers.length > 0
      ? params.answers.reduce((acc, a) => acc + Math.max(0, a.elapsedMs), 0) /
        params.answers.length
      : 0;

  const newlyUnlockedAchievements = evaluateAchievements(user, {
    mode: params.mode,
    passed: rewards.passed,
    scorePct: rewards.scorePct,
    hintsUsedCount: params.hintsUsedCount,
    avgElapsedMs,
  });

  let stars = 0;
  if (rewards.scorePct >= 90) stars = 3;
  else if (rewards.scorePct >= 70) stars = 2;
  else if (rewards.scorePct >= 50) stars = 1;

  user.claimedAttempts[params.idempotencyKey] = {
    idempotencyKey: params.idempotencyKey,
    mode: params.mode,
    localDate,
    claimedAt: new Date().toISOString(),
    rewards,
    newlyUnlockedAchievements,
    streakAfter,
    stars,
    unlockedNextLevel,
  };

  persistStore();

  const accuracyPct =
    user.totalQuestions > 0
      ? Math.round((user.totalCorrect / user.totalQuestions) * 100)
      : 0;

  return {
    alreadyAwarded: false,
    idempotencyKey: params.idempotencyKey,
    rewards,
    newlyUnlockedAchievements,
    streak: streakAfter,
    stars,
    unlockedNextLevel,
    userTotals: {
      xp: user.xp,
      coins: user.coins,
      streak: streakAfter,
      levelsCompleted: user.levelsCompleted,
      accuracyPct,
      hintsUsed: user.hintsUsed,
    },
  };
}

export function spendUserCoinsForHint(
  uid: string,
  cost = REWARD_RULES.HINT_COST_COINS,
): { ok: boolean; remainingCoins: number; hintsUsed: number } {
  const user = getOrCreateUserRewards(uid);
  if (user.coins < cost) {
    return { ok: false, remainingCoins: user.coins, hintsUsed: user.hintsUsed };
  }
  user.coins -= cost;
  user.hintsUsed += 1;
  persistStore();
  return { ok: true, remainingCoins: user.coins, hintsUsed: user.hintsUsed };
}

export function syncUserProfileToRewards(
  uid: string,
  input: {
    displayName?: string;
    board?: string;
    grade?: string;
    leaderboardOptIn?: boolean;
    dailyGoalMinutes?: number;
  },
): UserRewardsState {
  const user = getOrCreateUserRewards(uid);
  if (typeof input.displayName === 'string') {
    user.displayName = input.displayName.trim().slice(0, 80);
  }
  if (typeof input.board === 'string') {
    user.board = input.board.trim().slice(0, 64);
  }
  if (typeof input.grade === 'string') {
    user.grade = input.grade.trim().slice(0, 8);
  }
  if (typeof input.leaderboardOptIn === 'boolean') {
    user.leaderboardOptIn = input.leaderboardOptIn;
  }
  if (typeof input.dailyGoalMinutes === 'number' && input.dailyGoalMinutes > 0) {
    user.dailyGoalMinutes = Math.min(120, Math.max(5, Math.round(input.dailyGoalMinutes)));
  }
  persistStore();
  return user;
}

export function recordUploadQuizAttempt(params: {
  uid: string;
  idempotencyKey: string;
  materialId?: string;
  materialTitle?: string;
  localDate?: string;
  elapsedMinutes?: number;
  answers: Array<{ topic: string; isCorrect: boolean }>;
}): { alreadyRecorded: boolean; streak: number; newlyUnlockedAchievements: string[] } {
  const user = getOrCreateUserRewards(params.uid);
  if (user.claimedAttempts[params.idempotencyKey]) {
    return {
      alreadyRecorded: true,
      streak: user.streak,
      newlyUnlockedAchievements: [],
    };
  }

  const localDate = normalizeLocalDate(params.localDate);
  const mins = Math.max(1, Math.min(120, Math.round(params.elapsedMinutes || 2)));
  user.activeMinutesByDate[localDate] = (user.activeMinutesByDate[localDate] || 0) + mins;

  const correctCount = params.answers.filter((a) => a.isCorrect).length;
  const totalCount = Math.max(1, params.answers.length);
  user.totalCorrect += correctCount;
  user.totalQuestions += totalCount;

  recordTopicOutcomes(
    user.uploadTopics,
    'uploads',
    params.answers.map((a) => ({
      topic: a.topic,
      isCorrect: a.isCorrect,
      materialId: params.materialId,
      materialTitle: params.materialTitle,
    })),
  );

  const streakAfter = updateStreakForActivity(user, localDate);
  const newlyUnlocked = evaluateAchievements(user, {
    mode: 'skill-check',
    passed: false,
    scorePct: Math.round((correctCount / totalCount) * 100),
    hintsUsedCount: 0,
    avgElapsedMs: 0,
  });

  user.claimedAttempts[params.idempotencyKey] = {
    idempotencyKey: params.idempotencyKey,
    mode: 'skill-check',
    localDate,
    claimedAt: new Date().toISOString(),
    rewards: calculateAttemptRewards({
      answers: [],
      isJourneyLevel: false,
      isReplay: false,
      dailyXpUsedBefore: user.dailyXpByDate[localDate] || 0,
    }),
    newlyUnlockedAchievements: newlyUnlocked,
    streakAfter,
    stars: 0,
    unlockedNextLevel: false,
  };

  persistStore();
  return {
    alreadyRecorded: false,
    streak: streakAfter,
    newlyUnlockedAchievements: newlyUnlocked,
  };
}

export function getRewardsSummaryForUser(uid: string, localDate?: string) {
  const user = getOrCreateUserRewards(uid);
  const today = normalizeLocalDate(localDate);
  const effectiveStreak = computeEffectiveStreak(user.lastActivityDate, user.streak, today);
  const accuracyPct =
    user.totalQuestions > 0
      ? Math.round((user.totalCorrect / user.totalQuestions) * 100)
      : 0;

  const badges = ACHIEVEMENT_DEFINITIONS.map((def) => {
    const unlocked = user.achievements[def.code];
    return {
      code: def.code,
      title: def.title,
      rule: def.rule,
      unlocked: Boolean(unlocked),
      unlockedAt: unlocked?.unlockedAt || null,
    };
  });

  return {
    uid: user.uid,
    displayName: user.displayName,
    board: user.board,
    grade: user.grade,
    leaderboardOptIn: user.leaderboardOptIn,
    friendCode: user.friendCode,
    xp: user.xp,
    coins: user.coins,
    streak: effectiveStreak,
    bestStreak: user.bestStreak,
    levelsCompleted: user.levelsCompleted,
    hintsUsed: user.hintsUsed,
    accuracyPct,
    dailyXpUsedToday: user.dailyXpByDate[today] || 0,
    dailyXpCap: REWARD_RULES.DAILY_XP_CAP,
    minutesToday: user.activeMinutesByDate[today] || 0,
    dailyGoalMinutes: user.dailyGoalMinutes || 20,
    badges,
    unlockedCount: badges.filter((b) => b.unlocked).length,
  };
}

export function sendFriendRequestByCode(
  fromUid: string,
  targetFriendCode: string,
): { ok: boolean; error?: string; request?: FriendRequestRecord; targetDisplayName?: string } {
  const store = ensureStoreLoaded();
  const sender = getOrCreateUserRewards(fromUid);
  const cleanCode = targetFriendCode.trim().toUpperCase();
  if (!cleanCode) {
    return { ok: false, error: 'Please enter a valid friend code.' };
  }
  const target = Object.values(store.users).find(
    (u) => u.friendCode.toUpperCase() === cleanCode,
  );
  if (!target) {
    return { ok: false, error: 'No student matched that friend code.' };
  }
  if (target.uid === sender.uid) {
    return { ok: false, error: 'You cannot send a friend request to yourself.' };
  }

  // Check if an accepted or pending request already exists in either direction
  const existing = Object.values(store.friendRequests).find(
    (req) =>
      (req.fromUid === sender.uid && req.toUid === target.uid) ||
      (req.fromUid === target.uid && req.toUid === sender.uid),
  );
  if (existing) {
    if (existing.status === 'accepted') {
      return { ok: false, error: 'You are already friends on the leaderboard.' };
    }
    if (existing.status === 'pending') {
      return { ok: false, error: 'A friend request is already pending between you.' };
    }
  }

  const nowIso = new Date().toISOString();
  const id = `FR-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6)}`;
  const reqRecord: FriendRequestRecord = {
    id,
    fromUid: sender.uid,
    toUid: target.uid,
    status: 'pending',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  store.friendRequests[id] = reqRecord;
  persistStore();
  return {
    ok: true,
    request: reqRecord,
    targetDisplayName: target.displayName || 'Student',
  };
}

export function respondToFriendRequest(
  uid: string,
  requestId: string,
  decision: 'accept' | 'decline',
): { ok: boolean; error?: string; status?: 'accepted' | 'declined' } {
  const store = ensureStoreLoaded();
  const reqRecord = store.friendRequests[requestId];
  if (!reqRecord) {
    return { ok: false, error: 'Friend request not found.' };
  }
  if (reqRecord.toUid !== uid) {
    return { ok: false, error: 'Only the recipient can accept or decline this friend request.' };
  }
  reqRecord.status = decision === 'accept' ? 'accepted' : 'declined';
  reqRecord.updatedAt = new Date().toISOString();
  persistStore();
  return { ok: true, status: reqRecord.status };
}

export function getFriendsStatusForUser(uid: string) {
  const store = ensureStoreLoaded();
  const self = getOrCreateUserRewards(uid);
  const allReqs = Object.values(store.friendRequests);

  const incoming = allReqs
    .filter((r) => r.toUid === uid && r.status === 'pending')
    .map((r) => ({
      requestId: r.id,
      displayName: store.users[r.fromUid]?.displayName || 'Student',
      createdAt: r.createdAt,
    }));

  const outgoing = allReqs
    .filter((r) => r.fromUid === uid && r.status === 'pending')
    .map((r) => ({
      requestId: r.id,
      displayName: store.users[r.toUid]?.displayName || 'Student',
      createdAt: r.createdAt,
    }));

  const acceptedFriendUids = allReqs
    .filter((r) => r.status === 'accepted' && (r.fromUid === uid || r.toUid === uid))
    .map((r) => (r.fromUid === uid ? r.toUid : r.fromUid));

  return {
    friendCode: self.friendCode,
    incoming,
    outgoing,
    acceptedCount: acceptedFriendUids.length,
  };
}

export interface LeaderboardEntryPublic {
  displayName: string;
  xp: number;
  isSelf: boolean;
}

export function getLeaderboardForUser(
  uid: string,
  scope: 'friends' | 'class' | 'board',
): {
  optedIn: boolean;
  scope: 'friends' | 'class' | 'board';
  rows: LeaderboardEntryPublic[];
} {
  const store = ensureStoreLoaded();
  const self = getOrCreateUserRewards(uid);

  if (!self.leaderboardOptIn) {
    return { optedIn: false, scope, rows: [] };
  }

  let eligibleUsers: UserRewardsState[] = [];

  if (scope === 'friends') {
    const friendUids = new Set<string>([uid]);
    for (const req of Object.values(store.friendRequests)) {
      if (req.status === 'accepted') {
        if (req.fromUid === uid) friendUids.add(req.toUid);
        if (req.toUid === uid) friendUids.add(req.fromUid);
      }
    }
    eligibleUsers = Object.values(store.users).filter(
      (u) => friendUids.has(u.uid) && u.leaderboardOptIn === true,
    );
    // If user has no accepted friends yet, keep empty if strictly 0 accepted friends so empty state prompts adding friends!
    if (friendUids.size <= 1) {
      return { optedIn: true, scope, rows: [] };
    }
  } else if (scope === 'class') {
    const selfBoard = self.board.trim().toUpperCase();
    const selfGrade = self.grade.trim();
    if (!selfBoard || !selfGrade) {
      return { optedIn: true, scope, rows: [] };
    }
    eligibleUsers = Object.values(store.users).filter(
      (u) =>
        u.leaderboardOptIn === true &&
        u.board.trim().toUpperCase() === selfBoard &&
        u.grade.trim() === selfGrade,
    );
  } else {
    const selfBoard = self.board.trim().toUpperCase();
    if (!selfBoard) {
      return { optedIn: true, scope, rows: [] };
    }
    eligibleUsers = Object.values(store.users).filter(
      (u) => u.leaderboardOptIn === true && u.board.trim().toUpperCase() === selfBoard,
    );
  }

  const rows: LeaderboardEntryPublic[] = eligibleUsers
    .sort((a, b) => b.xp - a.xp || a.displayName.localeCompare(b.displayName))
    .slice(0, 50)
    .map((u) => ({
      displayName: u.displayName?.trim() || 'Student',
      xp: u.xp,
      isSelf: u.uid === uid,
    }));

  return { optedIn: true, scope, rows };
}

export interface ComputedTopicInsight {
  topic: string;
  source: 'journey' | 'uploads';
  attempts: number;
  correct: number;
  eligible: boolean; // true only when attempts >= 5
  smoothedAccuracy: number | null; // (correct + 2) / (attempts + 4) when attempts >= 5
  strengthPct: number | null;
  isWeak: boolean; // smoothedAccuracy < 0.6 && attempts >= 5
  intervalDays: number;
  nextReviewAt: string;
  subject?: string;
  board?: string;
  grade?: string;
  materialId?: string;
  materialTitle?: string;
}

function buildInsightsList(map: Record<string, TopicInsightRecord>): ComputedTopicInsight[] {
  return Object.values(map)
    .map((rec) => {
      const eligible = rec.attempts >= REWARD_RULES.INSIGHTS_MIN_ATTEMPTS;
      const smoothed = eligible ? computeSmoothedAccuracy(rec.correct, rec.attempts) : null;
      const isWeak = Boolean(
        eligible && smoothed !== null && smoothed < REWARD_RULES.INSIGHTS_WEAK_THRESHOLD,
      );
      return {
        topic: rec.topic,
        source: rec.source,
        attempts: rec.attempts,
        correct: rec.correct,
        eligible,
        smoothedAccuracy: smoothed !== null ? Number(smoothed.toFixed(4)) : null,
        strengthPct: smoothed !== null ? Math.round(smoothed * 100) : null,
        isWeak,
        intervalDays: rec.intervalDays,
        nextReviewAt: rec.nextReviewAt,
        subject: rec.subject,
        board: rec.board,
        grade: rec.grade,
        materialId: rec.materialId,
        materialTitle: rec.materialTitle,
      };
    })
    .sort((a, b) => {
      if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
      if (a.isWeak !== b.isWeak) return a.isWeak ? -1 : 1;
      return b.attempts - a.attempts;
    });
}

export function getTopicInsightsForUser(uid: string) {
  const user = getOrCreateUserRewards(uid);
  return {
    minAttemptsRequired: REWARD_RULES.INSIGHTS_MIN_ATTEMPTS,
    weakThreshold: REWARD_RULES.INSIGHTS_WEAK_THRESHOLD,
    spacedRepetitionDays: [...REWARD_RULES.SPACED_REPETITION_DAYS],
    journeyTopics: buildInsightsList(user.journeyTopics),
    uploadTopics: buildInsightsList(user.uploadTopics),
  };
}

const FORBIDDEN_FORGED_REWARD_KEYS = new Set([
  'xp',
  'xpEarned',
  'coins',
  'coinsEarned',
  'scorePct',
  'passed',
  'achievements',
  'streak',
  'correctCount',
  'totalQuestions',
  'orbCoins',
  'forcePass',
  'isCorrect',
  'stars',
]);

export function findForgedRewardFields(body: unknown): string[] {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return [];
  const keys = Object.keys(body as Record<string, unknown>);
  return keys.filter((k) => FORBIDDEN_FORGED_REWARD_KEYS.has(k));
}

export function cleanupDiagnosticRewardsUser(uid: string): boolean {
  if (!uid.startsWith('__diag_')) {
    return false;
  }
  const store = ensureStoreLoaded();
  if (!store.users[uid]) return false;
  delete store.users[uid];
  persistStore();
  return true;
}

