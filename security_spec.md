# Security Specification — Folio Account Sync

## 1. Data Invariants
1. Every document under `/users/{userId}` and all its subcollections (`books`, `books/{bookId}/chunks`, `progress`, `bookmarks`, `history`, `listeningEvents`, `settings/preferences`, `settings/music`) belongs strictly to the Firebase Auth user whose `uid` equals `userId`.
2. No unauthenticated client can read or write any document anywhere in Firestore (global default-deny catch-all).
3. No authenticated user can read, list, create, update, or delete another user's documents or subcollections.
4. `ownerId` / `uid` and `createdAt` are immutable after creation; `createdAt` and `updatedAt` must equal server `request.time`.
5. No shadow/ghost fields (e.g., `role`, `isAdmin`, `isVerified`) are permitted on any create or update.
6. Every string, numeric range, and array length is strictly bounded matching `firebase-blueprint.json`.
7. Every `allow list` rule explicitly enforces `isOwner(userId) && resource.data.ownerId == request.auth.uid` (no client-delegated filtering).
8. `books/{bookId}/chunks/{chunkId}` enforces parent existence via `exists()` on create/update and matches `bookId`.
9. Email/password accounts that have not yet verified their email are permitted to write strictly inside their own private `/users/{userId}` silo so newly signed-up accounts can save their books and listening history immediately without blocking access. No shared or admin write permissions exist.

## 2. Dirty Dozen Attack Payloads (All Must Return `PERMISSION_DENIED`)
1. Unauthenticated `get /users/abc123/books/book-1` → denied (`isSignedIn()` false).
2. User A `get /users/userB/progress/book-1` → denied (`isOwner()` false).
3. Any user `list /users` → denied (`allow list: if false`).
4. User A creates `/users/userA/books/book-1` with `ownerId: "userB"` → denied (`data.ownerId == request.auth.uid`).
5. User A creates `/users/userA/books/book-1` with extra ghost field `isAdmin: true` → denied (`hasOnly`).
6. User A creates `/users/userA/books/bad$id` with invalid ID characters → denied (`isValidId`).
7. User A creates `/users/userA/books/missing/chunks/c0` where parent book doesn't exist → denied (`exists()`).
8. User A creates `/users/userA/progress/book-1` with `completionRatio: 5.0` → denied (`<= 1`).
9. User A creates `/users/userA/history/2026-99-99` or non-date ID → denied (`dateKey` regex).
10. User A creates `/users/userA/settings/music` with `favoriteIds` containing 501 items → denied (`size() <= 500`).
11. User A updates `/users/userA/bookmarks/bm-1` modifying `ownerId` or `createdAt` → denied (immutability + `affectedKeys`).
12. User A creates `/users/userA/listeningEvents/ev-1` with spoofed client `createdAt` → denied (`== request.time`).
