# Security Specification — Entrenamiento Plan CNP (Shared Firestore Schema)

## 1. Data Invariants
1. **Strict Ownership Isolation**: Every document under `/users/{userId}/...` belongs strictly to `{userId}`. No authenticated user can read, list, create, update, or delete another user's documents.
2. **Email Verification Mandate**: All writes require `request.auth != null && request.auth.token.email_verified == true`.
3. **Path Variable Hardening**: Every single-document operation (`get`, `create`, `update`, `delete`) validates `{userId}` and `{docId}` / `{logId}` / `{exerciseId}` / `{entryId}` with `isValidId()` (`^[a-zA-Z0-9_\-]+$`, max 128 chars).
4. **Strict Schema & Zero Ghost Fields**: Every `create` enforces `hasAll` + `hasOnly` and every `update` enforces `isValid[Entity](incoming())` AND `affectedKeys().hasOnly(...)` with immutable `userId` and `createdAt`.
5. **Bounded Arrays & Strings**: Every string has an explicit `.size()` upper bound. Arrays (`splits <= 30`, `sensations <= 10`) enforce size caps and element type checks on index 0 when non-empty.
6. **Server Timestamps**: All `createdAt` on create and `updatedAt` on create/update must equal `request.time`.

## 2. The "Dirty Dozen" Payloads (All MUST Return PERMISSION_DENIED)
1. **Cross-User Read**: User B attempts `get` on `/users/{userA}/workoutLogs/log_1`.
2. **Cross-User List**: User B attempts `list` on `/users/{userA}/workoutLogs`.
3. **Identity Spoofing on Create**: User A writes to `/users/{userA}/workoutLogs/log_1` with `userId: "userB"`.
4. **Shadow/Ghost Field Injection**: User A creates a `WorkoutLog` with extra field `isAdmin: true`.
5. **Unverified Email Write**: Authenticated user with `email_verified: false` attempts to create a `WorkoutLog`.
6. **ID Poisoning**: User A attempts to create `/users/{userA}/workoutLogs/../../etc/passwd` or 200-char ID.
7. **Oversized String DoW**: User A creates a `WorkoutLog` with `notes` of 1,500 chars (> 600 limit).
8. **Unbounded Array Attack**: User A creates a `WorkoutLog` with 40 items in `splits` (> 30 limit).
9. **Array Type Poisoning**: User A creates a `WorkoutLog` with `sensations: [12345]`.
10. **Immutable Field Mutation**: User A updates `WorkoutLog` attempting to modify `createdAt` or `userId`.
11. **Client-Forged Timestamp**: User A creates `BodyWeightEntry` with client timestamp instead of `request.time`.
12. **Value Poisoning on Update**: User A updates `AthleteProfile` setting `targetWeightKg: "75kg"` (string instead of number) or negative `targetKcal: -500`.
13. **Arbitrary Plan Day Injection**: User A writes to `/users/{userA}/strengthPlans/domingo` (not in `['martes', 'jueves']`) or `/users/{userA}/runPlans/sabado`.
14. **Unbounded Steps DoW**: User A saves `CustomStrengthPlan` with 0 steps or 40 steps (> 25 limit) or malformed step element (`steps: ["invalid"]`).
15. **Ghost Field in Custom Plan**: User A updates `CustomRunPlan` injecting an extra field `role: "admin"` or mutating `dayId` / `userId`.

