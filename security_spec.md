# ScholarGraph Firestore Security Spec (Phase 0 TDD)

## 1. Data Invariants
1. **Strict Multi-Tenant Isolation**: Every document lives under `/users/{userId}` and is readable/writable solely by the authenticated, email-verified user matching `{userId}` (`request.auth.uid == userId`).
2. **PII Isolation**: User email addresses live only inside `/users/{userId}` and can never be listed or read by another user.
3. **Zero Privilege Escalation**: No `role` or `isAdmin` fields exist on user profiles or subcollections; unknown ("shadow") fields are rejected via `keys().hasOnly(...)`.
4. **Immutable Ownership & Creation Time**: `ownerId` (or `uid` on profile), `id`, and `createdAt` cannot change on update; `createdAt == request.time` on create and `updatedAt == request.time` on update.
5. **Path Variable Hardening**: Every single-doc operation validates IDs against `^[a-zA-Z0-9_\-]+$` with length `1..128`.
6. **Bounded Payloads**: Every string, number, and array has strict upper/lower bounds matching `firebase-blueprint.json`. No third-party API keys or base64 PDF blobs are stored in Firestore.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Cross-Tenant Read**: User B attempts `getDoc('/users/userA/papers/p1')`.
2. **Cross-Tenant List**: User B attempts `getDocs('/users/userA/papers')`.
3. **Unauthenticated Write**: Anonymous/signed-out request creates `/users/userA/folders/f1`.
4. **Unverified Email Write**: Auth token has `email_verified: false` attempting `setDoc('/users/userA')`.
5. **Identity Spoofing on Create**: User A creates `/users/userA/papers/p1` with `ownerId: 'userB'`.
6. **Ownership Mutation on Update**: User A updates `/users/userA/papers/p1` changing `ownerId` to `'userB'`.
7. **Shadow / Ghost Field Injection**: User A creates `/users/userA` with extra field `isAdmin: true`.
8. **ID Poisoning**: User A writes `/users/userA/folders/` with a 200-char ID or ID containing `.` / `$`.
9. **Client Timestamp Spoofing**: User A creates `/users/userA/folders/f1` with backdated `createdAt`.
10. **Oversized String Exhaustion**: User A updates `/users/userA/papers/p1` with a 50,000-character `abstract`.
11. **Unbounded Array Poisoning**: User A writes `/users/userA/papers/p1` with 100 entries in `tags` or non-string `tags[0]: 123`.
12. **Type Poisoning on Update**: User A updates `/users/userA/preferences/workspace` setting `defaultBibStyle: 'invalid-style'` or `theme: 42`.
