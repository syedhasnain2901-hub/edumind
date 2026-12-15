# EduMind AI — Firestore Security Specification

## 1. Data Invariants
1. **Default Deny**: Every unmatched path is denied read and write access (`match /{document=**} { allow read, write: if false; }`).
2. **Ownership Isolation**: Every student-owned collection (`users`, `materials`, `chunks`, `notes`, `quizzes`, `attempts`, `explanations`, `plans`, `chats`, `progress`, `errors`) is readable and writable strictly when `request.auth.uid == resource.data.uid` (and `incoming().uid == request.auth.uid` on create, `incoming().uid == existing().uid` on update).
3. **Relational Integrity (Master Gate)**: A `chunks` document cannot be created unless its parent `materials/{materialId}` document exists and belongs to `request.auth.uid`.
4. **Immutable Fields & Timestamps**: `uid` and `createdAt` are immutable once created. `createdAt == request.time` on create; `updatedAt == request.time` on update.
5. **Admin-Curated Syllabus Catalog**: `boards` and `syllabus` are readable by signed-in users and writable strictly by verified administrators (`isAdmin()`) with schema validation (`isValidBoard`, `isValidSyllabus`) and server timestamps. Students cannot modify catalog records.
6. **Server-Writable-Only Collections**: `questionBank`, `stats`, `achievements`, and `leaderboard` are never writable from client SDKs (`allow write: if false`). `stats` and `achievements` are readable only by their `uid` owner; `leaderboard` stores only anonymized alias + grade + XP + streak (zero PII).
7. **Admin Gate**: `isAdmin()` requires BOTH `request.auth.token.email` matching the verified admin allowlist AND `request.auth.token.email_verified == true`.
8. **Privilege Escalation Prevention**: `users` documents enforce `role == 'student'`, strict allowed keys (`hasAll` + `hasOnly`), and zero client-settable admin/subscription flags.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Identity Spoofing on Create**: User A tries creating `/materials/mat1` with `uid: "user_B"`. -> Rejected (`incoming().uid == request.auth.uid`).
2. **Shadow / Ghost Field Injection**: User A creates `/users/{uidA}` adding `isAdmin: true` or `role: "admin"`. -> Rejected (`hasOnly` + `role == 'student'`).
3. **Path ID Poisoning**: User A writes to `/notes/` with a 1,500-char ID or `../evil`. -> Rejected (`isValidId`).
4. **Unverified Email Admin Spoof**: Attacker sets email to `syedhasnainmehdi2901@gmail.com` with `email_verified: false`. -> Rejected (`email_verified == true`).
5. **Cross-User Read Scraping (List Query)**: User A lists `/notes` without filtering `uid == uidA`. -> Rejected (`resource.data.uid == request.auth.uid`).
6. **Orphan Chunk Creation**: User A creates `/chunks/c1` referencing non-existent or User B's `materialId`. -> Rejected (`exists` + `get(...).data.uid == request.auth.uid`).
7. **Client Timestamp Forgery**: User A creates `/plans/p1` with `createdAt` set to 1999-01-01. -> Rejected (`incoming().createdAt == request.time`).
8. **Immutable Field Tampering**: User A updates `/progress/p1` changing `uid` or `createdAt`. -> Rejected (`incoming().uid == existing().uid` and `affectedKeys().hasOnly(...)`).
9. **Client Tampering with Server Stats/Leaderboard**: User A creates/updates `/stats/{uidA}` or `/leaderboard/{uidA}` with `xp: 999999`. -> Rejected (`allow write: if false`).
10. **Client Write to Syllabus/QuestionBank**: User A creates/updates `/boards/b1`, `/syllabus/s1`, or `/questionBank/q1`. -> Rejected (`allow write: if false`).
11. **Oversized Array / String DoS**: User A writes `/chunks/c1` with `text` > 6000 chars or `embedding` > 1536 items. -> Rejected (strict `.size()` limits keep docs < 8 KB).
12. **PII Cross-Read on Users/Stats**: User A requests `get` on `/users/{uidB}` or `/stats/{uidB}`. -> Rejected (`resource.data.uid == request.auth.uid`).
13. **Material Terminal State Tampering**: User A updates a `ready` material trying to alter `fileHash`, `totalPages`, or `chunkCount`. -> Rejected (terminal state lock allows only `title` and `subject` edits once `ready`).
14. **Note Citation & Bound Tampering**: User A creates a `/notes/{noteId}` doc with >60 sections, >80 important terms, or updates `materialId`. -> Rejected (`sections.size() <= 60`, `importantTerms.size() <= 80`, `incoming().materialId == existing().materialId`).
