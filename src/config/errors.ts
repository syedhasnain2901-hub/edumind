export type CanonicalErrorCode =
  | 'E-AUTH-001'
  | 'E-AUTH-002'
  | 'E-AUTH-003'
  | 'E-AUTH-004'
  | 'E-AUTH-005'
  | 'E-UPLOAD-001'
  | 'E-UPLOAD-002'
  | 'E-UPLOAD-003'
  | 'E-UPLOAD-004'
  | 'E-UPLOAD-005'
  | 'E-UPLOAD-006'
  | 'E-UPLOAD-007'
  | 'E-NOTES-001'
  | 'E-NOTES-002'
  | 'E-QUIZ-001'
  | 'E-QUIZ-002'
  | 'E-QUIZ-003'
  | 'E-URDU-001'
  | 'E-URDU-002'
  | 'E-URDU-003'
  | 'E-PLAN-001'
  | 'E-CHAT-001'
  | 'E-CHAT-002'
  | 'E-VOICE-001'
  | 'E-VOICE-002'
  | 'E-VOICE-003'
  | 'E-SYL-001'
  | 'E-SYL-002'
  | 'E-SYL-003'
  | 'E-SYL-004'
  | 'E-BANK-001'
  | 'E-BANK-002'
  | 'E-GAME-001'
  | 'E-GAME-002'
  | 'E-REWARD-001'
  | 'E-REWARD-002'
  | 'E-NET-001'
  | 'E-AI-001'
  | 'E-AI-002'
  | 'E-AI-003'
  | 'E-AI-004'
  | 'E-AI-005'
  | 'E-SERVER-001'
  | 'E-DB-001'
  | 'E-DB-002'
  | 'AUTH_REQUIRED'
  | 'AUTH_INVALID_TOKEN'
  | 'AUTH_EXPIRED'
  | 'AUTH_FAILED'
  | 'AUTH_EMAIL_DISABLED'
  | 'AUTH_POPUP_CLOSED'
  | 'SERVER_TIMEOUT'
  | 'AI_TIMEOUT'
  | 'AI_EMBED_FAILED'
  | 'VALIDATION_ERROR'
  | 'UNKNOWN_ERROR'
  | 'DEMO_ERROR';

export type LegacyErrorAlias =
  | 'NETWORK_OFFLINE'
  | 'RATE_LIMITED'
  | 'AI_KEY_MISSING'
  | 'AI_UPSTREAM_ERROR'
  | 'AI_BAD_JSON'
  | 'PAYLOAD_TOO_LARGE'
  | 'PERMISSION_DENIED'
  | 'FILE_TOO_LARGE'
  | 'PAGE_LIMIT_EXCEEDED'
  | 'MATERIAL_LIMIT_REACHED'
  | 'ADMIN_ONLY'
  | 'SERVER_ERROR';

export type ErrorCode = CanonicalErrorCode | LegacyErrorAlias;

export interface AutoRetryRule {
  enabled: boolean;
  maxAttempts: number;
  delayMs: number;
  summary: string;
}

export interface ErrorAudienceCopy {
  titleEn: string;
  titleUr: string;
  messageEn: string;
  messageUr: string;
  stepsEn: string[];
  stepsUr: string[];
}

export interface ErrorCatalogItem {
  code: CanonicalErrorCode;
  titleEn: string;
  titleUr: string;
  messageEn: string;
  messageUr: string;
  stepsEn: string[];
  stepsUr: string[];
  autoRetry: AutoRetryRule;
  audience: 'student' | 'admin';
  studentCopy?: ErrorAudienceCopy;
}

const NO_RETRY: AutoRetryRule = {
  enabled: false,
  maxAttempts: 0,
  delayMs: 0,
  summary: 'Manual user action required before retrying.',
};

export const ERROR_CODE_ALIASES: Record<LegacyErrorAlias, CanonicalErrorCode> = {
  NETWORK_OFFLINE: 'E-NET-001',
  RATE_LIMITED: 'E-AI-001',
  AI_UPSTREAM_ERROR: 'E-AI-002',
  AI_BAD_JSON: 'E-AI-003',
  PAYLOAD_TOO_LARGE: 'E-AI-004',
  AI_KEY_MISSING: 'E-SERVER-001',
  PERMISSION_DENIED: 'E-DB-001',
  FILE_TOO_LARGE: 'E-UPLOAD-002',
  PAGE_LIMIT_EXCEEDED: 'E-UPLOAD-002',
  MATERIAL_LIMIT_REACHED: 'E-UPLOAD-007',
  ADMIN_ONLY: 'E-SYL-004',
  SERVER_ERROR: 'E-AI-002',
};

export function resolveCanonicalErrorCode(code: string | undefined | null): CanonicalErrorCode {
  if (!code) return 'UNKNOWN_ERROR';
  const trimmed = code.trim() as ErrorCode;
  if (trimmed in ERROR_CODE_ALIASES) {
    return ERROR_CODE_ALIASES[trimmed as LegacyErrorAlias];
  }
  if (trimmed in ERROR_CENTER) {
    return trimmed as CanonicalErrorCode;
  }
  return 'UNKNOWN_ERROR';
}

export function sanitizeErrorDetailsText(input: string): string {
  return String(input || '')
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[0-9A-Za-z\-_.=]{10,}/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/(?:sk|pk|key|token|secret)[-_:=][0-9A-Za-z\-_.]{8,}/gi, '[REDACTED_SECRET]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
    .replace(/([?&](?:key|token|auth|password|secret)=)[^&\s]+/gi, '$1[REDACTED]')
    .slice(0, 300)
    .trim();
}

export const ERROR_CENTER: Record<CanonicalErrorCode, ErrorCatalogItem> = {
  // Authentication (E-AUTH-001 .. E-AUTH-005)
  'E-AUTH-001': {
    code: 'E-AUTH-001',
    titleEn: 'Sign-in popup was blocked',
    titleUr: 'سائن ان پاپ اپ بلاک ہو گیا',
    messageEn: 'Your browser blocked the Google sign-in popup window.',
    messageUr: 'آپ کے براؤزر نے گوگل سائن ان پاپ اپ ونڈو کو روک دیا ہے۔',
    stepsEn: [
      'Allow popups for this site in your browser address bar.',
      'Click Continue with Google to try again.',
    ],
    stepsUr: [
      'اپنے براؤزر کے ایڈریس بار میں اس سائٹ کے لیے پاپ اپس کی اجازت دیں۔',
      'دوبارہ کوشش کرنے کے لیے گوگل کے ساتھ جاری رکھیں پر کلک کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  'E-AUTH-002': {
    code: 'E-AUTH-002',
    titleEn: 'Domain not authorized for sign-in',
    titleUr: 'ڈومین سائن ان کے لیے مجاز نہیں ہے',
    messageEn: 'This web address is not added to Firebase Authorized Domains yet.',
    messageUr: 'یہ ویب ایڈریس ابھی فائربیس کی مجاز ڈومینز میں شامل نہیں ہے۔',
    stepsEn: [
      'Open Firebase Console > Authentication > Settings > Authorized domains.',
      'Add this app domain and click Try again.',
    ],
    stepsUr: [
      'فائربیس کنسول میں Authentication > Settings > Authorized domains کھولیں۔',
      'اس ایپ کا ڈومین شامل کر کے دوبارہ کوشش کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'admin',
    studentCopy: {
      titleEn: 'Sign-in is being configured',
      titleUr: 'سائن ان سیٹ اپ ہو رہا ہے',
      messageEn: 'Sign-in for this web address is still being set up.',
      messageUr: 'اس ویب ایڈریس کے لیے سائن ان ابھی سیٹ اپ کیا جا رہا ہے۔',
      stepsEn: ['Please try again shortly or contact your teacher or admin.'],
      stepsUr: ['براہ کرم تھوڑی دیر بعد دوبارہ کوشش کریں۔'],
    },
  },
  'E-AUTH-003': {
    code: 'E-AUTH-003',
    titleEn: 'Account exists with another sign-in method',
    titleUr: 'اکاؤنٹ دوسرے طریقے سے موجود ہے',
    messageEn: 'An account with this email already exists using a different sign-in provider.',
    messageUr: 'اس ای میل پر پہلے سے کسی دوسرے سائن ان طریقے کے ساتھ اکاؤنٹ موجود ہے۔',
    stepsEn: [
      'Use Continue with Google or the original sign-in method you used first.',
      'If you forgot your password, use Forgot password on the Login tab.',
    ],
    stepsUr: [
      'گوگل کے ساتھ جاری رکھیں یا وہی طریقہ استعمال کریں جس سے آپ نے پہلی بار اکاؤنٹ بنایا تھا۔',
      'اگر پاس ورڈ بھول گئے ہیں تو لاگ ان ٹیب پر پاس ورڈ ری سیٹ استعمال کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  'E-AUTH-004': {
    code: 'E-AUTH-004',
    titleEn: 'Please log in again before deleting',
    titleUr: 'حذف کرنے سے پہلے دوبارہ لاگ ان کریں',
    messageEn: 'For your safety, deleting your account requires a fresh sign-in.',
    messageUr: 'آپ کی حفاظت کے لیے اکاؤنٹ حذف کرنے سے پہلے تازہ لاگ ان درکار ہے۔',
    stepsEn: [
      'Click Log in again & retry delete below.',
      'Complete sign-in so we can finish removing your account.',
    ],
    stepsUr: [
      'نیچے دیے گئے بٹن سے دوبارہ لاگ ان کر کے حذف کرنے کی کوشش کریں۔',
      'سائن ان مکمل کریں تاکہ آپ کا اکاؤنٹ مکمل طور پر حذف ہو سکے۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  'E-AUTH-005': {
    code: 'E-AUTH-005',
    titleEn: 'Email and password login is disabled',
    titleUr: 'ای میل اور پاس ورڈ لاگ ان غیر فعال ہے',
    messageEn: 'The Email/Password sign-in provider is not enabled for this project.',
    messageUr: 'اس پروجیکٹ میں ای میل اور پاس ورڈ سائن ان ابھی فعال نہیں ہے۔',
    stepsEn: [
      'Use Continue with Google to sign in right away.',
      'If needed, ask an admin to enable Email/Password sign-in.',
    ],
    stepsUr: [
      'فوری سائن ان کے لیے گوگل کے ساتھ جاری رکھیں پر کلک کریں۔',
      'ای میل اور پاس ورڈ فعال کرانے کے لیے ایڈمن سے رابطہ کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'student',
  },

  // Upload Pipeline (E-UPLOAD-001 .. E-UPLOAD-007)
  'E-UPLOAD-001': {
    code: 'E-UPLOAD-001',
    titleEn: 'Unsupported file type',
    titleUr: 'فائل کی قسم سپورٹ نہیں ہے',
    messageEn: 'Upload a PDF, DOCX, PPTX or TXT.',
    messageUr: 'براہ کرم PDF، DOCX، PPTX یا TXT فائل اپ لوڈ کریں۔',
    stepsEn: [
      'Save or export your study chapter as PDF, DOCX, PPTX, or TXT.',
      'Choose the converted file and upload again.',
    ],
    stepsUr: [
      'اپنے سبق کو PDF، DOCX، PPTX یا TXT فارمیٹ میں محفوظ کریں۔',
      'درست فائل منتخب کر کے دوبارہ اپ لوڈ کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  'E-UPLOAD-002': {
    code: 'E-UPLOAD-002',
    titleEn: 'File too large or too many pages',
    titleUr: 'فائل بہت بڑی یا صفحات زیادہ ہیں',
    messageEn: 'Split the file into smaller parts and upload each.',
    messageUr: 'فائل کو چھوٹے حصوں میں تقسیم کر کے الگ الگ اپ لوڈ کریں۔',
    stepsEn: [
      'Keep each file at or under 20 MB and 100 pages.',
      'Split large books by chapter and upload each chapter separately.',
    ],
    stepsUr: [
      'ہر فائل کا سائز 20 ایم بی اور صفحات 100 یا اس سے کم رکھیں۔',
      'بڑی کتاب کو ابواب میں تقسیم کر کے علیحدہ اپ لوڈ کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  'E-UPLOAD-003': {
    code: 'E-UPLOAD-003',
    titleEn: 'File is password protected',
    titleUr: 'فائل پر پاس ورڈ لگا ہے',
    messageEn: 'Remove the password, then upload again.',
    messageUr: 'پہلے پاس ورڈ ہٹائیں، پھر دوبارہ اپ لوڈ کریں۔',
    stepsEn: [
      'Open the document and save or print a copy without password protection.',
      'Upload the unlocked file.',
    ],
    stepsUr: [
      'دستاویز کھولیں اور پاس ورڈ کے بغیر نئی کاپی محفوظ کریں۔',
      'پاس ورڈ سے آزاد فائل دوبارہ اپ لوڈ کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  'E-UPLOAD-004': {
    code: 'E-UPLOAD-004',
    titleEn: 'Unreadable or empty scan',
    titleUr: 'فائل یا اسکین پڑھا نہیں جا سکا',
    messageEn: 'Upload a clearer scan or a text version.',
    messageUr: 'زیادہ واضح اسکین یا ٹیکسٹ ورژن اپ لوڈ کریں۔',
    stepsEn: [
      'Make sure the pages are bright, sharp, and not blank.',
      'If possible, upload the digital PDF, DOCX, PPTX, or TXT version.',
    ],
    stepsUr: [
      'یقینی بنائیں کہ صفحات واضح، روشن اور خالی نہیں ہیں۔',
      'اگر ممکن ہو تو ڈیجیٹل PDF، DOCX یا TXT ورژن اپ لوڈ کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  'E-UPLOAD-005': {
    code: 'E-UPLOAD-005',
    titleEn: 'Duplicate study file',
    titleUr: 'یہ فائل پہلے سے موجود ہے',
    messageEn: 'This file is already in your library. Open it instead.',
    messageUr: 'یہ فائل آپ کی لائبریری میں پہلے سے موجود ہے۔ اسے کھولیں۔',
    stepsEn: [
      'Select this material from your Study Material library below.',
      'Set it as active to make notes, quizzes, or Urdu explanations.',
    ],
    stepsUr: [
      'نیچے اپنی اسٹڈی لائبریری سے یہی فائل منتخب کریں۔',
      'نوٹس، کوئز یا اردو وضاحت کے لیے اسے فعال کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  'E-UPLOAD-006': {
    code: 'E-UPLOAD-006',
    titleEn: 'Processing stopped partway through',
    titleUr: 'فائل کی پروسیسنگ درمیان میں رک گئی',
    messageEn: 'Press Try again; it continues from the last finished page.',
    messageUr: 'دوبارہ کوشش کریں دبائیں؛ یہ آخری مکمل صفحے سے آگے جاری رہے گی۔',
    stepsEn: [
      'Keep your internet connection steady.',
      'Press Try again below to resume from the last finished page.',
    ],
    stepsUr: [
      'اپنا انٹرنیٹ کنیکشن مستحکم رکھیں۔',
      'آخری مکمل صفحے سے جاری رکھنے کے لیے نیچے دوبارہ کوشش کریں دبائیں۔',
    ],
    autoRetry: { enabled: true, maxAttempts: 1, delayMs: 1200, summary: 'Resumes from last finished page automatically once.' },
    audience: 'student',
  },
  'E-UPLOAD-007': {
    code: 'E-UPLOAD-007',
    titleEn: 'Study library is full',
    titleUr: 'اسٹڈی لائبریری بھر چکی ہے',
    messageEn: 'Delete a material to add a new one.',
    messageUr: 'نئی فائل شامل کرنے کے لیے پہلے کوئی پرانی فائل حذف کریں۔',
    stepsEn: [
      'You can store up to 10 study materials in your library.',
      'Delete an older material from your library, then upload the new file.',
    ],
    stepsUr: [
      'آپ اپنی لائبریری میں زیادہ سے زیادہ 10 فائلیں محفوظ کر سکتے ہیں۔',
      'لائبریری سے کوئی پرانی فائل حذف کر کے نئی فائل اپ لوڈ کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'student',
  },

  // Notes Maker (E-NOTES-001 .. E-NOTES-002)
  'E-NOTES-001': {
    code: 'E-NOTES-001',
    titleEn: 'Notes generation could not finish',
    titleUr: 'نوٹس تیار نہیں ہو سکے',
    messageEn: 'Could not finish generating notes from this material right now.',
    messageUr: 'اس مواد سے نوٹس کی تیاری مکمل نہیں ہو سکی۔',
    stepsEn: [
      'Your selected material is still kept ready.',
      'Click Try again to re-run notes generation.',
    ],
    stepsUr: [
      'آپ کا منتخب کردہ اسٹڈی مواد محفوظ ہے۔',
      'نوٹس دوبارہ تیار کرنے کے لیے دوبارہ کوشش کریں پر کلک کریں۔',
    ],
    autoRetry: { enabled: true, maxAttempts: 1, delayMs: 1200, summary: 'Retries notes pass once if transient.' },
    audience: 'student',
  },
  'E-NOTES-002': {
    code: 'E-NOTES-002',
    titleEn: 'Material is too short or unreadable',
    titleUr: 'مواد بہت مختصر یا ناقابلِ مطالعہ ہے',
    messageEn: 'Upload a longer text version',
    messageUr: 'مزید طویل ٹیکسٹ ورژن اپ لوڈ کریں۔',
    stepsEn: [
      'Fewer than 2 grounded study sections could be built from this file.',
      'Upload a clearer or longer text version of your chapter and try again.',
    ],
    stepsUr: [
      'اس فائل سے کم از کم 2 مستند اسٹڈی حصے تیار نہیں ہو سکے۔',
      'اپنے باب کا زیادہ واضح یا طویل ٹیکسٹ ورژن اپ لوڈ کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'student',
  },

  // Quiz Generator & Grader (E-QUIZ-001 .. E-QUIZ-003)
  'E-QUIZ-001': {
    code: 'E-QUIZ-001',
    titleEn: 'Not enough material for this quiz size',
    titleUr: 'اتنے سوالات کے لیے مواد ناکافی ہے',
    messageEn: 'Your selected material does not have enough sections for that many questions.',
    messageUr: 'آپ کے منتخب کردہ مواد میں اتنے سوالات بنانے کے لیے کافی حصے موجود نہیں ہیں۔',
    stepsEn: [
      'Pick a smaller number of questions (such as 5).',
      'Or select a longer study chapter and try again.',
    ],
    stepsUr: [
      'کم سوالات (مثلاً 5) منتخب کریں۔',
      'یا کوئی طویل سبق منتخب کر کے دوبارہ کوشش کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  'E-QUIZ-002': {
    code: 'E-QUIZ-002',
    titleEn: 'Quiz generation could not finish',
    titleUr: 'کوئز تیار نہیں ہو سکا',
    messageEn: 'Could not build verified quiz questions from your material right now.',
    messageUr: 'اس وقت آپ کے مواد سے تصدیق شدہ سوالات تیار نہیں ہو سکے۔',
    stepsEn: [
      'Your study material is unchanged.',
      'Press Try again or switch to Medium / MCQ mode.',
    ],
    stepsUr: [
      'آپ کا اسٹڈی مواد محفوظ ہے۔',
      'دوبارہ کوشش کریں یا MCQ موڈ منتخب کریں۔',
    ],
    autoRetry: { enabled: true, maxAttempts: 1, delayMs: 1200, summary: 'Retries invalid AI JSON once automatically.' },
    audience: 'student',
  },
  'E-QUIZ-003': {
    code: 'E-QUIZ-003',
    titleEn: 'Short answer grading paused',
    titleUr: 'مختصر جواب کی جانچ عارضی طور پر رک گئی',
    messageEn: 'Could not grade your short answer automatically right now.',
    messageUr: 'اس وقت آپ کے مختصر جواب کی خودکار جانچ مکمل نہیں ہو سکی۔',
    stepsEn: [
      'Your typed answer is still kept on screen.',
      'Press Try again in a moment to finish grading.',
    ],
    stepsUr: [
      'آپ کا لکھا ہوا جواب محفوظ ہے۔',
      'جانچ مکمل کرنے کے لیے تھوڑی دیر بعد دوبارہ کوشش کریں۔',
    ],
    autoRetry: { enabled: true, maxAttempts: 1, delayMs: 1500, summary: 'Retries short-answer grading once.' },
    audience: 'student',
  },

  // Urdu Explainer (E-URDU-001 .. E-URDU-003)
  'E-URDU-001': {
    code: 'E-URDU-001',
    titleEn: 'Add text to explain in Urdu',
    titleUr: 'اردو وضاحت کے لیے متن درج کریں',
    messageEn: 'Paste the text you want explained or pick it from your material.',
    messageUr: 'وہ جملہ یا پیراگراف درج کریں جس کی اردو میں وضاحت چاہیے۔',
    stepsEn: [
      'Type or paste at least one full sentence from your chapter.',
      'Or pick a passage from your uploaded Study Material.',
    ],
    stepsUr: [
      'اپنے سبق سے کم از کم ایک مکمل جملہ درج کریں۔',
      'یا اپنے اپ لوڈ کردہ مواد سے کوئی اقتباس منتخب کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  'E-URDU-002': {
    code: 'E-URDU-002',
    titleEn: 'Selected text is too long',
    titleUr: 'منتخب متن بہت طویل ہے',
    messageEn: 'Use a smaller part (up to 6,000 characters at once).',
    messageUr: 'براہ کرم ایک وقت میں چھوٹا حصہ (6,000 حروف تک) منتخب کریں۔',
    stepsEn: [
      'Select a single paragraph or section instead of the whole chapter.',
      'Click Explain in Urdu again.',
    ],
    stepsUr: [
      'پورے باب کے بجائے ایک پیراگراف یا مختصر حصہ منتخب کریں۔',
      'دوبارہ اردو وضاحت پر کلک کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  'E-URDU-003': {
    code: 'E-URDU-003',
    titleEn: 'Urdu script check failed',
    titleUr: 'اردو اسکرپٹ کی جانچ مکمل نہ ہو سکی',
    messageEn: 'The explanation did not pass the natural Urdu script check after retrying.',
    messageUr: 'دوبارہ کوشش کے بعد بھی وضاحت درست اردو رسم الخط کے معیار پر پوری نہیں اتری۔',
    stepsEn: [
      'Press Try again; your source text is still kept.',
      'If it repeats, try explaining one sentence at a time.',
    ],
    stepsUr: [
      'دوبارہ کوشش کریں؛ آپ کا اصل متن محفوظ ہے۔',
      'اگر مسئلہ برقرار رہے تو ایک وقت میں ایک جملہ آزمائیں۔',
    ],
    autoRetry: { enabled: true, maxAttempts: 1, delayMs: 1000, summary: 'Server retries once with strict Urdu script instruction.' },
    audience: 'student',
  },

  // Study Planner (E-PLAN-001)
  'E-PLAN-001': {
    code: 'E-PLAN-001',
    titleEn: 'Exam date is in the past',
    titleUr: 'امتحان کی تاریخ گزر چکی ہے',
    messageEn: 'The selected exam date is set in the past. Please update it to a future date.',
    messageUr: 'منتخب کردہ امتحان کی تاریخ گزر چکی ہے۔ براہ کرم اسے مستقبل کی تاریخ پر سیٹ کریں۔',
    stepsEn: [
      'Pick a future exam date for your subjects.',
      'Click Generate plan again.',
    ],
    stepsUr: [
      'اپنے مضامین کے لیے مستقبل کی درست تاریخ منتخب کریں۔',
      'دوبارہ پلان تیار کریں پر کلک کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'student',
  },

  // VOLTY Chat & Voice (E-CHAT-001 .. E-CHAT-002, E-VOICE-001 .. E-VOICE-003)
  'E-CHAT-001': {
    code: 'E-CHAT-001',
    titleEn: 'VOLTY is temporarily busy',
    titleUr: 'ولٹی اس وقت مصروف ہے',
    messageEn: 'The assistant could not complete your reply right now.',
    messageUr: 'ولٹی اس وقت جواب مکمل نہیں کر سکا۔',
    stepsEn: [
      'Wait a few moments.',
      'Click Try again to resend your question.',
    ],
    stepsUr: [
      'کچھ دیر انتظار کریں۔',
      'اپنا سوال دوبارہ بھیجنے کے لیے دوبارہ کوشش کریں۔',
    ],
    autoRetry: { enabled: true, maxAttempts: 1, delayMs: 1200, summary: 'Retries chat request once on transient failure.' },
    audience: 'student',
  },
  'E-CHAT-002': {
    code: 'E-CHAT-002',
    titleEn: 'Reply was cut off',
    titleUr: 'جواب ادھورا رہ گیا',
    messageEn: 'The response length was interrupted before finishing.',
    messageUr: 'جواب کا کچھ حصہ درمیان میں منقطع ہو گیا۔',
    stepsEn: ['Click Continue or Try again to complete the rest of the explanation.'],
    stepsUr: ['بقیہ وضاحت مکمل کرنے کے لیے دوبارہ کوشش کریں پر کلک کریں۔'],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  'E-VOICE-001': {
    code: 'E-VOICE-001',
    titleEn: 'Microphone blocked',
    titleUr: 'مائیکروفون بلاک ہے',
    messageEn: 'Allow the microphone in the browser address bar, then press the mic again.',
    messageUr: 'براؤزر ایڈریس بار میں مائیکروفون کی اجازت دیں، پھر مائیک دوبارہ دبائیں۔',
    stepsEn: [
      'Click the padlock or site-settings icon in the browser address bar.',
      'Enable Microphone permission and press the mic button again.',
    ],
    stepsUr: ['براؤزر کے ایڈریس بار میں مائیکروفون کی اجازت فعال کریں۔'],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  'E-VOICE-002': {
    code: 'E-VOICE-002',
    titleEn: 'No speech heard',
    titleUr: 'کوئی آواز سنائی نہیں دی',
    messageEn: 'Speak closer or type your question.',
    messageUr: 'مائیکروفون کے قریب بولیں یا اپنا سوال ٹائپ کریں۔',
    stepsEn: [
      'Check your microphone volume.',
      'Speak clearly or type your question in the text box.',
    ],
    stepsUr: ['اپنا مائیک چیک کریں یا ٹیکسٹ باکس میں سوال لکھیں۔'],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  'E-VOICE-003': {
    code: 'E-VOICE-003',
    titleEn: 'No Urdu voice found',
    titleUr: 'اردو آواز دستیاب نہیں ہے',
    messageEn: 'Use the text reply or install an Urdu voice in your device settings.',
    messageUr: 'ٹیکسٹ جواب پڑھیں یا اپنی ڈیوائس کی سیٹنگز میں اردو آواز انسٹال کریں۔',
    stepsEn: ['Read the Urdu text reply or install an Urdu speech pack in your device settings.'],
    stepsUr: ['اردو متن پڑھیں یا ڈیوائس کی سیٹنگز میں اردو وائس پیک انسٹال کریں۔'],
    autoRetry: NO_RETRY,
    audience: 'student',
  },

  // Syllabus & Board Research (E-SYL-001 .. E-SYL-004)
  'E-SYL-001': {
    code: 'E-SYL-001',
    titleEn: 'No syllabus found',
    titleUr: 'نصاب نہیں ملا',
    messageEn: 'No official or verified syllabus found for this board, class, or subject.',
    messageUr: 'اس بورڈ، کلاس یا مضمون کے لیے کوئی سرکاری یا تصدیق شدہ نصاب نہیں ملا۔',
    stepsEn: [
      'Verify the selected board and subject name.',
      'Request research for this subject or choose an available subject.',
    ],
    stepsUr: [
      'منتخب کردہ بورڈ اور مضمون کا نام چیک کریں۔',
      'اس مضمون کو ریسرچ کیو میں شامل کریں یا کوئی دوسرا دستیاب مضمون منتخب کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  'E-SYL-002': {
    code: 'E-SYL-002',
    titleEn: 'Conflicting syllabus sources',
    titleUr: 'نصاب کے متضاد ذرائع',
    messageEn: 'Multiple conflicting curriculum versions were found for this board.',
    messageUr: 'اس بورڈ کے لیے نصاب کے متضاد یا مختلف نسخے پائے گئے ہیں۔',
    stepsEn: [
      'Admin review is needed to verify the current textbook edition.',
      'Retry search or verify sources in the Board Research console.',
    ],
    stepsUr: [
      'موجودہ درسی کتب ایڈیشن کی تصدیق کے لیے ایڈمن جائزہ درکار ہے۔',
      'تلاش دوبارہ آزمائیں یا بورڈ ریسرچ کنسول میں تصدیق کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'admin',
    studentCopy: {
      titleEn: 'Syllabus is being verified',
      titleUr: 'نصاب کی تصدیق جاری ہے',
      messageEn: 'This board syllabus is currently under review. Please choose another subject.',
      messageUr: 'اس بورڈ کے نصاب کی تصدیق جاری ہے۔ براہ کرم دوسرا مضمون منتخب کریں۔',
      stepsEn: ['Choose another cataloged subject while review finishes.'],
      stepsUr: ['تصدیق مکمل ہونے تک دوسرا دستیاب مضمون منتخب کریں۔'],
    },
  },
  'E-SYL-003': {
    code: 'E-SYL-003',
    titleEn: 'Search grounding quota reached',
    titleUr: 'تلاش کی حد ختم ہو گئی',
    messageEn: 'Many syllabus lookups right now; wait 30 seconds and we retry for you.',
    messageUr: 'اس وقت تلاش کی حد پوری ہو گئی ہے؛ 30 سیکنڈ انتظار کریں۔',
    stepsEn: [
      'Wait 30 seconds for search capacity to reset.',
      'Click Try again to resume board research.',
    ],
    stepsUr: [
      'تلاش کی گنجائش بحال ہونے کے لیے 30 سیکنڈ انتظار کریں۔',
      'بورڈ ریسرچ دوبارہ شروع کرنے کے لیے دوبارہ کوشش کریں پر کلک کریں۔',
    ],
    autoRetry: { enabled: true, maxAttempts: 1, delayMs: 30000, summary: 'Retries board search after 30s rate-limit cooldown.' },
    audience: 'student',
  },
  'E-SYL-004': {
    code: 'E-SYL-004',
    titleEn: 'Admin access required',
    titleUr: 'ایڈمن رسائی محدود ہے',
    messageEn: 'This page is restricted to verified administrators.',
    messageUr: 'یہ صفحہ صرف تصدیق شدہ ایڈمنز کے لیے دستیاب ہے۔',
    stepsEn: [
      'Return to your student dashboard.',
      'Sign in with an authorized administrator account if you manage diagnostics or syllabi.',
    ],
    stepsUr: [
      'اپنے اسٹوڈنٹ ڈیش بورڈ پر واپس جائیں۔',
      'اگر آپ ایڈمن ہیں تو تصدیق شدہ ایڈمن اکاؤنٹ سے سائن ان کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'student',
  },

  // Question Bank & Journey Game (E-BANK-001 .. E-BANK-002, E-GAME-001 .. E-GAME-002)
  'E-BANK-001': {
    code: 'E-BANK-001',
    titleEn: 'Subject syllabus not ready yet',
    titleUr: 'اس مضمون کا نصاب ابھی تیار نہیں ہے',
    messageEn: 'This subject is not ready yet because its syllabus has not been verified by Board Research.',
    messageUr: 'یہ مضمون ابھی تیار نہیں ہے کیونکہ اس کا نصاب بورڈ ریسرچ سے تصدیق شدہ نہیں ہے۔',
    stepsEn: [
      'Click Request Research if shown above so this subject is queued.',
      'Choose another cataloged subject while the syllabus is being prepared.',
    ],
    stepsUr: [
      'اوپر دیے گئے بٹن سے ریسرچ کی درخواست دیں تاکہ یہ مضمون تیار ہو سکے۔',
      'نصاب کی تیاری کے دوران کوئی دوسرا تصدیق شدہ مضمون منتخب کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  'E-BANK-002': {
    code: 'E-BANK-002',
    titleEn: 'Level generation failed',
    titleUr: 'لیول کی تیاری ناکام ہو گئی',
    messageEn: 'Could not generate validated questions for this level right now.',
    messageUr: 'اس لیول کے لیے تصدیق شدہ سوالات تیار نہیں ہو سکے۔',
    stepsEn: [
      'Click Try again to re-run question loading and validation.',
      'Nothing from your Journey progress was lost.',
    ],
    stepsUr: [
      'سوالات کی تیاری دوبارہ شروع کرنے کے لیے دوبارہ کوشش کریں دبائیں۔',
      'آپ کی جرنی کی پیش رفت محفوظ ہے۔',
    ],
    autoRetry: { enabled: true, maxAttempts: 1, delayMs: 1500, summary: 'Retries question bank load once automatically.' },
    audience: 'student',
  },
  'E-GAME-001': {
    code: 'E-GAME-001',
    titleEn: 'Could not load level questions',
    titleUr: 'لیول کے سوالات لوڈ نہیں ہو سکے',
    messageEn: 'Volt Run could not fetch questions for this level right now.',
    messageUr: 'اس وقت اس لیول کے سوالات لوڈ نہیں ہو سکے۔',
    stepsEn: [
      'Click Try again to reload the level from the Question Bank.',
      'Or switch to Classic mode as a fallback.',
    ],
    stepsUr: [
      'سوالات دوبارہ لوڈ کرنے کے لیے دوبارہ کوشش کریں پر کلک کریں۔',
      'یا متبادل کے طور پر کلاسک موڈ استعمال کریں۔',
    ],
    autoRetry: { enabled: true, maxAttempts: 1, delayMs: 1200, summary: 'Retries loading level questions once.' },
    audience: 'student',
  },
  'E-GAME-002': {
    code: 'E-GAME-002',
    titleEn: 'Could not check your answer',
    titleUr: 'آپ کا جواب چیک نہیں ہو سکا',
    messageEn: 'The answer check failed after retrying. Please check your connection and reconnect.',
    messageUr: 'دوبارہ کوشش کے بعد بھی جواب کی تصدیق نہیں ہو سکی۔ براہ کرم اپنا انٹرنیٹ کنیکشن چیک کریں۔',
    stepsEn: [
      'Check your Wi-Fi or mobile data connection.',
      'Click Reconnect & retry to submit this answer without losing your level.',
    ],
    stepsUr: [
      'اپنا وائی فائی یا موبائل ڈیٹا چیک کریں۔',
      'لیول ضائع کیے بغیر دوبارہ کوشش کریں پر کلک کریں۔',
    ],
    autoRetry: { enabled: true, maxAttempts: 2, delayMs: 1000, summary: 'Retries answer verification up to 2 times.' },
    audience: 'student',
  },

  // Rewards & Insights (E-REWARD-001 .. E-REWARD-002)
  'E-REWARD-001': {
    code: 'E-REWARD-001',
    titleEn: 'Stats sync delayed',
    titleUr: 'اسکور اور انعامات کی ہم آہنگی میں تاخیر',
    messageEn: 'Could not update your XP and coins right away. Retrying safely in the background.',
    messageUr: 'آپ کے ایکس پی اور سکے فوری طور پر اپ ڈیٹ نہیں ہو سکے۔ پس منظر میں محفوظ طریقے سے دوبارہ کوشش کی جا رہی ہے۔',
    stepsEn: [
      'Your attempt is saved locally with a unique verification key so XP is never doubled.',
      'Click Try again once your connection is steady.',
    ],
    stepsUr: [
      'آپ کی کوشش ایک منفرد شناختی کلید کے ساتھ محفوظ ہے تاکہ ایکس پی دوگنا نہ ہو۔',
      'انٹرنیٹ مستحکم ہونے پر دوبارہ کوشش کریں پر کلک کریں۔',
    ],
    autoRetry: { enabled: true, maxAttempts: 2, delayMs: 1500, summary: 'Queues idempotent reward sync on reconnect.' },
    audience: 'student',
  },
  'E-REWARD-002': {
    code: 'E-REWARD-002',
    titleEn: 'Could not load leaderboard',
    titleUr: 'لیڈر بورڈ لوڈ نہیں ہو سکا',
    messageEn: 'We could not load the opt-in leaderboard right now.',
    messageUr: 'اس وقت آپٹ ان لیڈر بورڈ لوڈ نہیں ہو سکا۔',
    stepsEn: [
      'Check your internet connection.',
      'Click Try again to reload the rankings.',
    ],
    stepsUr: [
      'اپنا انٹرنیٹ کنیکشن چیک کریں۔',
      'درجہ بندی دوبارہ لوڈ کرنے کے لیے دوبارہ کوشش کریں پر کلک کریں۔',
    ],
    autoRetry: { enabled: true, maxAttempts: 1, delayMs: 1000, summary: 'Retries leaderboard fetch once.' },
    audience: 'student',
  },

  // Shared Network, AI, Server & Database Codes (E-NET-001, E-AI-001..004, E-SERVER-001, E-DB-001..002)
  'E-NET-001': {
    code: 'E-NET-001',
    titleEn: 'Connection unavailable',
    titleUr: 'انٹرنیٹ دستیاب نہیں ہے',
    messageEn: 'Check your internet, we will retry automatically.',
    messageUr: 'اپنا انٹرنیٹ چیک کریں، ہم خودکار طور پر دوبارہ کوشش کریں گے۔',
    stepsEn: [
      'Check your Wi-Fi or mobile data connection.',
      'Your current screen is safe — wait a moment or click Try again.',
    ],
    stepsUr: [
      'اپنا وائی فائی یا موبائل ڈیٹا چیک کریں۔',
      'آپ کا کام محفوظ ہے — تھوڑا انتظار کریں یا دوبارہ کوشش کریں پر کلک کریں۔',
    ],
    autoRetry: { enabled: true, maxAttempts: 2, delayMs: 1200, summary: 'Automatically retries up to 2 times with backoff.' },
    audience: 'student',
  },
  'E-AI-001': {
    code: 'E-AI-001',
    titleEn: 'Too many requests right now',
    titleUr: 'اس وقت بہت زیادہ درخواستیں ہیں',
    messageEn: 'Many requests right now; wait 30 seconds, we retry for you.',
    messageUr: 'اس وقت بہت زیادہ درخواستیں موصول ہو رہی ہیں؛ 30 سیکنڈ انتظار کریں، ہم دوبارہ کوشش کر رہے ہیں۔',
    stepsEn: [
      'Wait 30 seconds while requests clear.',
      'Click Try again if your result has not loaded yet.',
    ],
    stepsUr: [
      'درخواستوں کا بوجھ کم ہونے کے لیے 30 سیکنڈ انتظار کریں۔',
      'اگر نتیجہ ظاہر نہ ہو تو دوبارہ کوشش کریں پر کلک کریں۔',
    ],
    autoRetry: { enabled: true, maxAttempts: 1, delayMs: 30000, summary: 'Auto-retries on HTTP 429 cooldown.' },
    audience: 'student',
  },
  'E-AI-002': {
    code: 'E-AI-002',
    titleEn: 'Study AI temporarily unavailable',
    titleUr: 'اے آئی ماڈل عارضی طور پر دستیاب نہیں',
    messageEn: 'The study model could not respond right now after trying fallback models.',
    messageUr: 'اس وقت اسٹڈی ماڈل جواب نہیں دے سکا۔',
    stepsEn: [
      'Wait a few seconds for the service to recover.',
      'Click Try again; your entered work is still saved.',
    ],
    stepsUr: [
      'سروس بحال ہونے کے لیے چند سیکنڈ انتظار کریں۔',
      'دوبارہ کوشش کریں؛ آپ کا ڈیٹا محفوظ ہے۔',
    ],
    autoRetry: { enabled: true, maxAttempts: 1, delayMs: 1200, summary: 'Server switches to fallback model and retries once.' },
    audience: 'student',
  },
  'E-AI-003': {
    code: 'E-AI-003',
    titleEn: 'Could not read AI answer',
    titleUr: 'اے آئی کا جواب پڑھا نہیں جا سکا',
    messageEn: 'Press Try again; nothing was lost.',
    messageUr: 'دوبارہ کوشش کریں دبائیں؛ آپ کا کچھ ضائع نہیں ہوا۔',
    stepsEn: [
      'Press Try again to request a fresh formatted answer.',
      'If it repeats, switch to a shorter passage or Short detail mode.',
    ],
    stepsUr: [
      'نیا درست جواب حاصل کرنے کے لیے دوبارہ کوشش کریں دبائیں۔',
      'اگر مسئلہ برقرار رہے تو مختصر متن منتخب کریں۔',
    ],
    autoRetry: { enabled: true, maxAttempts: 1, delayMs: 800, summary: 'Server retries once with strict JSON format enforcement.' },
    audience: 'student',
  },
  'E-AI-004': {
    code: 'E-AI-004',
    titleEn: 'Request too large',
    titleUr: 'درخواست بہت بڑی ہے',
    messageEn: 'Use a smaller part.',
    messageUr: 'براہ کرم چھوٹا حصہ استعمال کریں۔',
    stepsEn: [
      'Select a shorter section, fewer pages, or shorter pasted text.',
      'Click Try again with the smaller part.',
    ],
    stepsUr: [
      'مختصر باب، کم صفحات یا کم متن منتخب کریں۔',
      'چھوٹے حصے کے ساتھ دوبارہ کوشش کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  'E-AI-005': {
    code: 'E-AI-005',
    titleEn: 'Content could not be processed',
    titleUr: 'اس متن پر کارروائی نہیں ہو سکی',
    messageEn: 'This text could not be processed. Try a different part of your material.',
    messageUr: 'اس متن پر کارروائی نہیں کی جا سکی۔ اپنے مواد کا کوئی دوسرا حصہ آزمائیں۔',
    stepsEn: [
      'Select a different paragraph or chapter from your study material.',
      'Click Try again with clear educational text.',
    ],
    stepsUr: [
      'اپنے مطالعاتی مواد سے کوئی دوسرا پیراگراف یا باب منتخب کریں۔',
      'واضح تعلیمی متن کے ساتھ دوبارہ کوشش کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  'E-SERVER-001': {
    code: 'E-SERVER-001',
    titleEn: 'Server AI configuration missing',
    titleUr: 'سرور کی اے آئی ترتیب نامکمل ہے',
    messageEn: 'GEMINI_API_KEY is not configured in the server environment.',
    messageUr: 'سرور کے ماحول میں GEMINI_API_KEY موجود نہیں ہے۔',
    stepsEn: [
      'Add GEMINI_API_KEY in the server environment settings (Settings > Secrets).',
      'Restart the server and re-run checks on /debug.',
    ],
    stepsUr: [
      'سرور کی سیٹنگز میں GEMINI_API_KEY شامل کریں۔',
      'سرور دوبارہ شروع کریں اور /debug پر چیک کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'admin',
    studentCopy: {
      titleEn: 'Service is being set up',
      titleUr: 'سروس سیٹ اپ کی جا رہی ہے',
      messageEn: 'Service is being set up. Please try again shortly.',
      messageUr: 'سروس سیٹ اپ کی جا رہی ہے۔ براہ کرم تھوڑی دیر بعد دوبارہ کوشش کریں۔',
      stepsEn: [
        'Your study data is safe.',
        'Please wait a little while and click Try again.',
      ],
      stepsUr: [
        'آپ کا اسٹڈی ڈیٹا محفوظ ہے۔',
        'تھوڑی دیر انتظار کر کے دوبارہ کوشش کریں۔',
      ],
    },
  },
  'E-DB-001': {
    code: 'E-DB-001',
    titleEn: 'Permission denied',
    titleUr: 'رسائی کی اجازت نہیں ملی',
    messageEn: 'Log in again.',
    messageUr: 'براہ کرم دوبارہ لاگ ان کریں۔',
    stepsEn: [
      'Log in again with your own verified account.',
      'Refresh the page and try your action again.',
    ],
    stepsUr: [
      'اپنے تصدیق شدہ اکاؤنٹ سے دوبارہ لاگ ان کریں۔',
      'صفحہ ریفریش کر کے دوبارہ کوشش کریں۔',
    ],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  'E-DB-002': {
    code: 'E-DB-002',
    titleEn: 'Could not save changes',
    titleUr: 'تبدیلیاں محفوظ نہیں ہو سکیں',
    messageEn: 'Your last change was not saved; press Try again.',
    messageUr: 'آپ کی آخری تبدیلی محفوظ نہیں ہوئی؛ دوبارہ کوشش کریں دبائیں۔',
    stepsEn: [
      'Check that your internet connection is steady.',
      'Press Try again so your change saves cleanly.',
    ],
    stepsUr: [
      'یقینی بنائیں کہ آپ کا انٹرنیٹ کنیکشن مستحکم ہے۔',
      'اپنی تبدیلی محفوظ کرنے کے لیے دوبارہ کوشش کریں دبائیں۔',
    ],
    autoRetry: { enabled: true, maxAttempts: 1, delayMs: 1200, summary: 'Safe idempotent write retry when network recovers.' },
    audience: 'student',
  },

  // Supporting internal/auth/timeout codes retained cleanly in the Error Center
  AUTH_REQUIRED: {
    code: 'AUTH_REQUIRED',
    titleEn: 'Sign in required',
    titleUr: 'سائن ان درکار ہے',
    messageEn: 'You need to sign in before using this study tool.',
    messageUr: 'اس اسٹڈی ٹول کو استعمال کرنے کے لیے سائن ان ہونا ضروری ہے۔',
    stepsEn: ['Open the Login page.', 'Continue with Google or your account.', 'Try your action again.'],
    stepsUr: ['لاگ ان صفحہ کھولیں۔', 'گوگل یا اپنے اکاؤنٹ سے سائن ان کریں۔', 'اپنا عمل دوبارہ آزمائیں۔'],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  AUTH_INVALID_TOKEN: {
    code: 'AUTH_INVALID_TOKEN',
    titleEn: 'Session needs refresh',
    titleUr: 'سیشن کی تجدید درکار ہے',
    messageEn: 'Your login token could not be verified.',
    messageUr: 'آپ کا سائن ان ٹوکن تصدیق نہیں ہو سکا۔',
    stepsEn: ['Refresh the page.', 'If the issue continues, log out and sign in again.'],
    stepsUr: ['صفحہ ریفریش کریں۔', 'اگر مسئلہ برقرار رہے تو لاگ آؤٹ کر کے دوبارہ سائن ان کریں۔'],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  AUTH_EXPIRED: {
    code: 'AUTH_EXPIRED',
    titleEn: 'Session expired',
    titleUr: 'سیشن ختم ہو گیا',
    messageEn: 'For your safety, your sign-in session has expired.',
    messageUr: 'آپ کی حفاظت کے لیے سائن ان سیشن ختم ہو گیا ہے۔',
    stepsEn: ['Sign in again on the login screen.', 'Click Try again.'],
    stepsUr: ['لاگ ان اسکرین پر دوبارہ سائن ان کریں۔', 'دوبارہ کوشش کریں پر کلک کریں۔'],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  AUTH_FAILED: {
    code: 'AUTH_FAILED',
    titleEn: 'Could not sign in',
    titleUr: 'سائن ان ممکن نہ ہو سکا',
    messageEn: 'We could not complete your sign-in right now.',
    messageUr: 'اس وقت سائن ان مکمل نہیں ہو سکا۔',
    stepsEn: ['Check your email and password or Google account.', 'Ensure your internet connection is active.', 'Click Try again.'],
    stepsUr: ['اپنا ای میل، پاس ورڈ یا گوگل اکاؤنٹ چیک کریں۔', 'یقینی بنائیں کہ انٹرنیٹ چل رہا ہے۔', 'دوبارہ کوشش کریں۔'],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  AUTH_EMAIL_DISABLED: {
    code: 'AUTH_EMAIL_DISABLED',
    titleEn: 'Use Google Sign-In',
    titleUr: 'گوگل سائن ان استعمال کریں',
    messageEn: 'Email and password login is not enabled yet. Please continue with Google.',
    messageUr: 'ای میل اور پاس ورڈ لاگ ان ابھی فعال نہیں ہے۔ گوگل کے ساتھ سائن ان کریں۔',
    stepsEn: ['Click Continue with Google to sign in immediately.'],
    stepsUr: ['فوری سائن ان کے لیے گوگل کے ساتھ جاری رکھیں پر کلک کریں۔'],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  AUTH_POPUP_CLOSED: {
    code: 'AUTH_POPUP_CLOSED',
    titleEn: 'Google sign-in window closed',
    titleUr: 'گوگل سائن ان ونڈو بند ہو گئی',
    messageEn: 'The Google sign-in popup was closed before finishing.',
    messageUr: 'گوگل سائن ان ونڈو مکمل ہونے سے پہلے بند ہو گئی۔',
    stepsEn: ['Click Continue with Google again.', 'Allow popups if your browser blocked them.'],
    stepsUr: ['دوبارہ گوگل کے ساتھ جاری رکھیں پر کلک کریں۔', 'اگر براؤزر پاپ اپ روک رہا ہے تو اجازت دیں۔'],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  SERVER_TIMEOUT: {
    code: 'SERVER_TIMEOUT',
    titleEn: 'Request timed out',
    titleUr: 'درخواست کا وقت ختم ہو گیا',
    messageEn: 'The server did not respond in time.',
    messageUr: 'سرور نے مقررہ وقت میں جواب نہیں دیا۔',
    stepsEn: ['Wait a few seconds.', 'Click Try again.'],
    stepsUr: ['کچھ سیکنڈ انتظار کریں۔', 'دوبارہ کوشش کریں پر کلک کریں۔'],
    autoRetry: { enabled: true, maxAttempts: 1, delayMs: 1200, summary: 'Retries once after server timeout.' },
    audience: 'student',
  },
  AI_TIMEOUT: {
    code: 'AI_TIMEOUT',
    titleEn: 'Study assistant timed out',
    titleUr: 'اے آئی کا وقت ختم ہو گیا',
    messageEn: 'Generating this response took longer than 60 seconds.',
    messageUr: 'جواب تیار کرنے میں 60 سیکنڈ سے زیادہ وقت لگ گیا۔',
    stepsEn: ['Try a shorter passage or fewer questions.', 'Click Try again.'],
    stepsUr: ['مختصر متن یا کم سوالات کے ساتھ کوشش کریں۔', 'دوبارہ کوشش کریں پر کلک کریں۔'],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  AI_EMBED_FAILED: {
    code: 'AI_EMBED_FAILED',
    titleEn: 'Indexing failed',
    titleUr: 'مواد انڈیکس نہ ہو سکا',
    messageEn: 'Could not prepare study chunks for search.',
    messageUr: 'تلاش کے لیے اسٹڈی حصے تیار نہیں ہو سکے۔',
    stepsEn: ['Wait a moment and click Try again.'],
    stepsUr: ['تھوڑی دیر انتظار کر کے دوبارہ کوشش کریں۔'],
    autoRetry: { enabled: true, maxAttempts: 1, delayMs: 1000, summary: 'Retries embedding batch once.' },
    audience: 'student',
  },
  VALIDATION_ERROR: {
    code: 'VALIDATION_ERROR',
    titleEn: 'Check your input',
    titleUr: 'اپنی معلومات چیک کریں',
    messageEn: 'Some required details are missing or invalid.',
    messageUr: 'کچھ ضروری معلومات نامکمل یا غلط ہیں۔',
    stepsEn: ['Review the highlighted fields.', 'Correct them and click Try again.'],
    stepsUr: ['متعلقہ خانوں کو چیک کریں۔', 'درست معلومات درج کر کے دوبارہ کوشش کریں۔'],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  UNKNOWN_ERROR: {
    code: 'UNKNOWN_ERROR',
    titleEn: 'Something went wrong',
    titleUr: 'کچھ غلط ہو گیا',
    messageEn: 'An unexpected error interrupted this action.',
    messageUr: 'ایک غیر متوقع خرابی کی وجہ سے یہ عمل رک گیا۔',
    stepsEn: ['Click Try again.', 'If it keeps happening, copy details and share the Error ID.'],
    stepsUr: ['دوبارہ کوشش کریں۔', 'اگر مسئلہ برقرار رہے تو تفصیلات کاپی کر کے Error ID محفوظ کریں۔'],
    autoRetry: NO_RETRY,
    audience: 'student',
  },
  DEMO_ERROR: {
    code: 'DEMO_ERROR',
    titleEn: 'Could not read this file',
    titleUr: 'یہ فائل پڑھی نہیں جا سکی',
    messageEn: 'Sample Error Center preview showing how student errors appear.',
    messageUr: 'ایرر سینٹر کا نمونہ جو دکھاتا ہے کہ طلبہ کو غلطی کیسے نظر آتی ہے۔',
    stepsEn: ['Check that the file is a readable PDF, DOCX, PPTX, or TXT under 20 MB.', 'Ensure it has 100 pages or fewer.'],
    stepsUr: ['چیک کریں کہ فائل 20 ایم بی سے کم اور قابلِ مطالعہ ہے.', 'یقینی بنائیں کہ صفحات 100 یا کم ہیں۔'],
    autoRetry: NO_RETRY,
    audience: 'admin',
  },
};

export interface AppErrorInfo {
  code: CanonicalErrorCode;
  errorId: string;
  title: string;
  message: string;
  steps: string[];
  route: string;
  timestamp: string;
  autoRetry: AutoRetryRule;
  audience: 'student' | 'admin';
}

export function getAudienceErrorCopy(
  code: ErrorCode,
  language: 'en' | 'ur' = 'en',
  isAdmin = false,
): ErrorAudienceCopy & { canonicalCode: CanonicalErrorCode; entry: ErrorCatalogItem } {
  const canonicalCode = resolveCanonicalErrorCode(code);
  const entry = ERROR_CENTER[canonicalCode] || ERROR_CENTER.UNKNOWN_ERROR;
  const useStudentOverride = !isAdmin && Boolean(entry.studentCopy);
  const source = useStudentOverride && entry.studentCopy ? entry.studentCopy : entry;
  return {
    canonicalCode,
    entry,
    titleEn: source.titleEn,
    titleUr: source.titleUr,
    messageEn: source.messageEn,
    messageUr: source.messageUr,
    stepsEn: source.stepsEn,
    stepsUr: source.stepsUr,
  };
}

export function buildAppError(
  code: ErrorCode,
  language: 'en' | 'ur' = 'en',
  customMessage?: string,
  route = typeof window !== 'undefined' ? window.location.pathname : '/',
  customErrorId?: string,
  isAdmin = false,
): AppErrorInfo {
  const { canonicalCode, entry, titleEn, titleUr, messageEn, messageUr, stepsEn, stepsUr } =
    getAudienceErrorCopy(code, language, isAdmin);
  const isUr = language === 'ur';

  // Never allow custom server error details to leak into admin-only student overrides (e.g. E-SERVER-001)
  const allowCustomMessage = Boolean(customMessage) && (isAdmin || !entry.studentCopy);
  const safeMessage = allowCustomMessage && customMessage
    ? sanitizeErrorDetailsText(customMessage)
    : isUr
      ? messageUr
      : messageEn;

  const cleanRoute = sanitizeErrorDetailsText(route || '/').split('?')[0] || '/';

  return {
    code: canonicalCode,
    errorId:
      customErrorId ||
      (canonicalCode.startsWith('E-')
        ? `${canonicalCode} (${Date.now().toString(36).toUpperCase()})`
        : `EDM-${canonicalCode.slice(0, 6)}-${Date.now().toString(36).toUpperCase()}`),
    title: isUr ? titleUr : titleEn,
    message: safeMessage || (isUr ? messageUr : messageEn),
    steps: isUr ? stepsUr : stepsEn,
    route: cleanRoute,
    timestamp: new Date().toISOString(),
    autoRetry: entry.autoRetry,
    audience: entry.audience,
  };
}

export function formatSanitizedErrorDetails(error: AppErrorInfo, isAdmin = false): string {
  const resolved = getAudienceErrorCopy(error.code, 'en', isAdmin);
  const safeTitle =
    !isAdmin && resolved.entry.studentCopy
      ? resolved.titleEn
      : sanitizeErrorDetailsText(error.title || resolved.titleEn);
  const safeRoute = sanitizeErrorDetailsText(error.route || '/').split('?')[0] || '/';
  return [
    'EduMind AI Error Details',
    `Code: ${resolved.canonicalCode}`,
    `Error ID: ${sanitizeErrorDetailsText(error.errorId || 'EDM-ERR')}`,
    `Route: ${safeRoute}`,
    `Time: ${error.timestamp || new Date().toISOString()}`,
    `Summary: ${safeTitle}`,
  ].join('\n');
}
