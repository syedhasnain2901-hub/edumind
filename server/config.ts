import fs from 'node:fs';
import path from 'node:path';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseProjectConfig(): FirebaseAppletConfig {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf-8');
    return JSON.parse(raw) as FirebaseAppletConfig;
  } catch {
    return {
      projectId: 'gen-lang-client-0543775838',
      firestoreDatabaseId: 'ai-studio-3f1f3cc4-4ff0-4c11-8fcb-8645466cbddd',
    };
  }
}

const firebaseConfig = loadFirebaseProjectConfig();

export const SERVER_CONFIG = {
  PORT: Number(process.env.PORT || 3000),
  MODEL_NAME: 'gemini-4-hydrogen',
  FALLBACK_MODEL_NAME: 'gemini-3.5-flash-lite',
  EMBEDDING_MODEL: 'gemini-embedding-2',
  EMBEDDING_DIMENSIONS: 512,
  MIN_RETRIEVAL_SIMILARITY: 0.65,
  MAX_FILE_BYTES: 20 * 1024 * 1024,
  MAX_PAGES: 100,
  ADMIN_EMAIL: 'syedhasnainmehdi2901@gmail.com',
  ADMIN_EMAILS: [
    'syedhasnainmehdi2901@gmail.com',
    'syedhasnain2901@gmail.com',
  ],
  MAX_REQUEST_BYTES: 1024 * 1024, // 1 MB JSON payload limit
  AI_TIMEOUT_MS: 60_000,
  RATE_LIMIT_MAX: 500,
  RATE_LIMIT_WINDOW_MS: 60_000,
  FIREBASE_PROJECT_ID: firebaseConfig.projectId,
  FIRESTORE_DATABASE_ID: firebaseConfig.firestoreDatabaseId || '(default)',
} as const;
