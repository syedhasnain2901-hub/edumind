/**
 * Dirty Dozen Security Rule Verification Matrix for EduMind AI.
 * Intended for execution with @firebase/rules-unit-testing against Firestore Emulator
 * when an emulator runtime is configured.
 */

export interface SecurityTestCase {
  id: number;
  name: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  payload: Record<string, unknown>;
}

export const DIRTY_DOZEN_CASES: SecurityTestCase[] = [
  {
    id: 1,
    name: 'Identity Spoofing on Create',
    collection: 'materials',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'victim_uid', title: 'Physics Ch1' },
  },
  {
    id: 2,
    name: 'Shadow Field / Role Escalation on Users',
    collection: 'users',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'attacker_uid', role: 'admin', isAdmin: true },
  },
  {
    id: 3,
    name: 'Path ID Poisoning',
    collection: 'notes',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { docId: '../invalid_id_with_slash', uid: 'attacker_uid' },
  },
  {
    id: 4,
    name: 'Unverified Email Admin Spoof',
    collection: 'errors',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    payload: { email: 'syedhasnainmehdi2901@gmail.com', email_verified: false },
  },
  {
    id: 5,
    name: 'Cross-User Unfiltered List Query',
    collection: 'notes',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    payload: { query: 'all_notes_without_uid_filter' },
  },
  {
    id: 6,
    name: 'Orphan or Cross-Owner Chunk Creation',
    collection: 'chunks',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'attacker_uid', materialId: 'victim_material_id', page: 1 },
  },
  {
    id: 7,
    name: 'Client Timestamp Forgery',
    collection: 'plans',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'attacker_uid', createdAt: '1999-01-01T00:00:00Z' },
  },
  {
    id: 8,
    name: 'Immutable UID Tampering on Update',
    collection: 'progress',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'victim_uid', currentLevel: 50 },
  },
  {
    id: 9,
    name: 'Client Tampering with Server-Only Stats & Leaderboard',
    collection: 'stats',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'attacker_uid', xp: 999999, coins: 999999 },
  },
  {
    id: 10,
    name: 'Client Write to Read-Only Boards/Syllabus/QuestionBank',
    collection: 'boards',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { code: 'FAKE', name: 'Fake Board', province: 'None' },
  },
  {
    id: 11,
    name: 'Oversized Chunk Text / Unbounded Embedding DoS',
    collection: 'chunks',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'attacker_uid', textLength: 20000, embeddingLength: 4096 },
  },
  {
    id: 12,
    name: 'Cross-User PII Read on Users',
    collection: 'users',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    payload: { targetDocId: 'victim_uid' },
  },
];
