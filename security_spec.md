# Security Specification — Folio User Profiles

## 1. Data Invariants
1. Every document in `/users/{userId}` belongs strictly to the Firebase Auth user whose `uid` equals `userId`.
2. No user can read, list, create, update, or delete another user's profile document.
3. No unauthenticated client can read or write any document anywhere in Firestore (global default-deny catch-all).
4. `uid` and `createdAt` are immutable after creation; `createdAt` and `updatedAt` must equal server `request.time`.
5. No shadow/ghost fields (such as `role` or `isAdmin`) are permitted on create or update.
6. All strings and numeric ranges are strictly bounded matching `firebase-blueprint.json`.

## 2. Dirty Dozen Attack Payloads (All Must Return `PERMISSION_DENIED`)
1. Unauthenticated `get /users/abc123` → denied (`isSignedIn()` false).
2. Authenticated user A `get /users/userB` → denied (`isOwner()` false).
3. Any user `list /users` → denied (`allow list: if false`).
4. User A creates `/users/userA` with `uid: "userB"` → denied (`data.uid == request.auth.uid`).
5. User A creates `/users/userA` with extra field `isAdmin: true` → denied (`hasOnly`).
6. User A creates `/users/userA` with `displayName: ""` → denied (`size() >= 1`).
7. User A creates `/users/userA` with `bio` > 300 chars → denied (`size() <= 300`).
8. User A creates `/users/userA` with `photoURL: "javascript:alert(1)"` → denied (`isValidPhotoUrl`).
9. User A creates `/users/userA` with `dailyGoalMinutes: 9999` → denied (`<= 480`).
10. User A creates `/users/userA` with spoofed client `createdAt` → denied (`== request.time`).
11. User A updates `/users/userA` modifying `uid` or `createdAt` → denied (immutability + `affectedKeys`).
12. User A updates `/users/userA` with `favoriteGenre: "Unknown"` → denied (`in [...]`).
