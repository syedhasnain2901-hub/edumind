import { Router, type Response } from 'express';
import { verifyFirebaseToken, type AuthenticatedRequest } from '../middleware/auth.ts';
import {
  findForgedRewardFields,
  getFriendsStatusForUser,
  getLeaderboardForUser,
  getRewardsSummaryForUser,
  getTopicInsightsForUser,
  recordUploadQuizAttempt,
  respondToFriendRequest,
  sendFriendRequestByCode,
  syncUserProfileToRewards,
} from '../services/rewardsEngine.ts';

export const rewardsRouter = Router();

function sendRewardsError(
  res: Response,
  status: number,
  code: string,
  message: string,
  fix: string,
) {
  res.status(status).json({
    ok: false,
    error: {
      code,
      errorId: `EDM-RWD-${Date.now().toString(36).toUpperCase()}`,
      message,
      fix,
    },
  });
}

// Reject any forged XP/coins/achievement fields anywhere on rewards mutations
function rejectForgedBody(req: AuthenticatedRequest, res: Response): boolean {
  const forged = findForgedRewardFields(req.body);
  if (forged.length > 0) {
    sendRewardsError(
      res,
      400,
      'VALIDATION_ERROR',
      `Client-supplied reward fields (${forged.join(', ')}) are not allowed. Rewards are computed exclusively on the server.`,
      'Complete a level or quiz normally so the server calculates your rewards.',
    );
    return true;
  }
  return false;
}

// GET /api/rewards/summary
rewardsRouter.get('/summary', verifyFirebaseToken, (req: AuthenticatedRequest, res: Response) => {
  const uid = req.user?.uid;
  if (!uid) {
    sendRewardsError(res, 401, 'AUTH_REQUIRED', 'Sign in required.', 'Sign in and try again.');
    return;
  }
  const localDate = typeof req.query.localDate === 'string' ? req.query.localDate : undefined;
  const summary = getRewardsSummaryForUser(uid, localDate);
  res.json({ ok: true, ...summary });
});

// POST /api/rewards/profile-sync
rewardsRouter.post(
  '/profile-sync',
  verifyFirebaseToken,
  (req: AuthenticatedRequest, res: Response) => {
    const uid = req.user?.uid;
    if (!uid) {
      sendRewardsError(res, 401, 'AUTH_REQUIRED', 'Sign in required.', 'Sign in and try again.');
      return;
    }
    if (rejectForgedBody(req, res)) return;

    const { displayName, board, grade, leaderboardOptIn, dailyGoalMinutes } = req.body || {};
    const updated = syncUserProfileToRewards(uid, {
      displayName: typeof displayName === 'string' ? displayName : undefined,
      board: typeof board === 'string' ? board : undefined,
      grade: typeof grade === 'string' || typeof grade === 'number' ? String(grade) : undefined,
      leaderboardOptIn: typeof leaderboardOptIn === 'boolean' ? leaderboardOptIn : undefined,
      dailyGoalMinutes:
        typeof dailyGoalMinutes === 'number' && Number.isFinite(dailyGoalMinutes)
          ? dailyGoalMinutes
          : undefined,
    });

    res.json({
      ok: true,
      leaderboardOptIn: updated.leaderboardOptIn,
      friendCode: updated.friendCode,
    });
  },
);

// POST /api/rewards/opt-in
rewardsRouter.post('/opt-in', verifyFirebaseToken, (req: AuthenticatedRequest, res: Response) => {
  const uid = req.user?.uid;
  if (!uid) {
    sendRewardsError(res, 401, 'AUTH_REQUIRED', 'Sign in required.', 'Sign in and try again.');
    return;
  }
  if (rejectForgedBody(req, res)) return;

  const { optIn, displayName, board, grade } = req.body || {};
  if (typeof optIn !== 'boolean') {
    sendRewardsError(
      res,
      400,
      'VALIDATION_ERROR',
      'optIn must be true or false.',
      'Use the Leaderboard opt-in switch to enable or disable sharing.',
    );
    return;
  }

  const updated = syncUserProfileToRewards(uid, {
    leaderboardOptIn: optIn,
    displayName: typeof displayName === 'string' ? displayName : undefined,
    board: typeof board === 'string' ? board : undefined,
    grade: typeof grade === 'string' || typeof grade === 'number' ? String(grade) : undefined,
  });

  res.json({ ok: true, leaderboardOptIn: updated.leaderboardOptIn });
});

// GET /api/rewards/leaderboard?scope=friends|class|board
rewardsRouter.get('/leaderboard', verifyFirebaseToken, (req: AuthenticatedRequest, res: Response) => {
  const uid = req.user?.uid;
  if (!uid) {
    sendRewardsError(res, 401, 'AUTH_REQUIRED', 'Sign in required.', 'Sign in and try again.');
    return;
  }
  const rawScope = String(req.query.scope || 'class').toLowerCase();
  const scope: 'friends' | 'class' | 'board' =
    rawScope === 'friends' || rawScope === 'board' ? rawScope : 'class';

  const result = getLeaderboardForUser(uid, scope);
  res.json({ ok: true, ...result });
});

// GET /api/rewards/friends
rewardsRouter.get('/friends', verifyFirebaseToken, (req: AuthenticatedRequest, res: Response) => {
  const uid = req.user?.uid;
  if (!uid) {
    sendRewardsError(res, 401, 'AUTH_REQUIRED', 'Sign in required.', 'Sign in and try again.');
    return;
  }
  const status = getFriendsStatusForUser(uid);
  res.json({ ok: true, ...status });
});

// POST /api/rewards/friends/request
rewardsRouter.post(
  '/friends/request',
  verifyFirebaseToken,
  (req: AuthenticatedRequest, res: Response) => {
    const uid = req.user?.uid;
    if (!uid) {
      sendRewardsError(res, 401, 'AUTH_REQUIRED', 'Sign in required.', 'Sign in and try again.');
      return;
    }
    if (rejectForgedBody(req, res)) return;

    const { friendCode } = req.body || {};
    const result = sendFriendRequestByCode(uid, String(friendCode || ''));
    if (!result.ok) {
      sendRewardsError(
        res,
        400,
        'VALIDATION_ERROR',
        result.error || 'Could not send friend request.',
        'Double-check your friend code and try again.',
      );
      return;
    }
    res.json({
      ok: true,
      requestId: result.request?.id,
      targetDisplayName: result.targetDisplayName,
    });
  },
);

// POST /api/rewards/friends/respond
rewardsRouter.post(
  '/friends/respond',
  verifyFirebaseToken,
  (req: AuthenticatedRequest, res: Response) => {
    const uid = req.user?.uid;
    if (!uid) {
      sendRewardsError(res, 401, 'AUTH_REQUIRED', 'Sign in required.', 'Sign in and try again.');
      return;
    }
    if (rejectForgedBody(req, res)) return;

    const { requestId, decision } = req.body || {};
    if (decision !== 'accept' && decision !== 'decline') {
      sendRewardsError(
        res,
        400,
        'VALIDATION_ERROR',
        'Decision must be accept or decline.',
        'Click Accept or Decline on the friend request.',
      );
      return;
    }

    const result = respondToFriendRequest(uid, String(requestId || ''), decision);
    if (!result.ok) {
      sendRewardsError(
        res,
        400,
        'VALIDATION_ERROR',
        result.error || 'Could not update friend request.',
        'Refresh your friends list and try again.',
      );
      return;
    }
    res.json({ ok: true, status: result.status });
  },
);

// GET /api/rewards/insights
rewardsRouter.get('/insights', verifyFirebaseToken, (req: AuthenticatedRequest, res: Response) => {
  const uid = req.user?.uid;
  if (!uid) {
    sendRewardsError(res, 401, 'AUTH_REQUIRED', 'Sign in required.', 'Sign in and try again.');
    return;
  }
  const insights = getTopicInsightsForUser(uid);
  res.json({ ok: true, ...insights });
});

// POST /api/rewards/insights/upload-attempt
rewardsRouter.post(
  '/insights/upload-attempt',
  verifyFirebaseToken,
  (req: AuthenticatedRequest, res: Response) => {
    const uid = req.user?.uid;
    if (!uid) {
      sendRewardsError(res, 401, 'AUTH_REQUIRED', 'Sign in required.', 'Sign in and try again.');
      return;
    }
    if (rejectForgedBody(req, res)) return;

    const { idempotencyKey, materialId, materialTitle, localDate, elapsedMinutes, answers } =
      req.body || {};
    if (!Array.isArray(answers) || answers.length === 0 || answers.length > 50) {
      sendRewardsError(
        res,
        400,
        'VALIDATION_ERROR',
        'Quiz answers array is required.',
        'Submit a completed quiz to record insights.',
      );
      return;
    }

    const cleanKey =
      typeof idempotencyKey === 'string' && idempotencyKey.trim()
        ? idempotencyKey.trim().slice(0, 128)
        : `UP-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

    const cleanAnswers = answers
      .filter((a): a is { topic?: unknown; isCorrect?: unknown } => Boolean(a && typeof a === 'object'))
      .map((a) => ({
        topic: String(a.topic || 'General').trim().slice(0, 140),
        isCorrect: Boolean(a.isCorrect),
      }));

    const out = recordUploadQuizAttempt({
      uid,
      idempotencyKey: cleanKey,
      materialId: typeof materialId === 'string' ? materialId.slice(0, 128) : undefined,
      materialTitle: typeof materialTitle === 'string' ? materialTitle.slice(0, 160) : undefined,
      localDate: typeof localDate === 'string' ? localDate : undefined,
      elapsedMinutes: typeof elapsedMinutes === 'number' ? elapsedMinutes : undefined,
      answers: cleanAnswers,
    });

    res.json({ ok: true, ...out });
  },
);

// Anti-cheat explicit guard route: reject direct XP/coin claims from clients
rewardsRouter.post('/claim', verifyFirebaseToken, (req: AuthenticatedRequest, res: Response) => {
  if (rejectForgedBody(req, res)) return;
  sendRewardsError(
    res,
    400,
    'VALIDATION_ERROR',
    'Direct reward claims are not accepted. Rewards are granted exclusively when completing a verified server level or quiz session.',
    'Complete a Journey level or Quick Quiz session to earn XP and coins.',
  );
});
