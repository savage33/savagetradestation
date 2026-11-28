# Security Specification & Payload-First TDD

## 1. Data Invariants
1. **Strict Tenant Isolation**: Every document in `/users/{userId}` and its subcollections (`workspaces`, `scripts`, `alerts`, `trades`, `vault`, `achievements`) belongs exclusively to `userId` (`request.auth.uid == userId`) and requires `request.auth.token.email_verified == true`.
2. **Master Gate Parent Presence**: No subcollection document (`workspaces`, `scripts`, `alerts`, `trades`, `vault`, `achievements`) can be written unless the parent `/users/{userId}` profile document exists.
3. **Immutable Ownership & Temporal Integrity**: `uid` / `ownerId` and `createdAt` can never change on update. `createdAt == request.time` on create; `updatedAt == request.time` on update.
4. **Strict Key Allowlisting & Size Bounds**: Every write validates `keys().hasAll(...) && keys().hasOnly(...)`, string lengths (`<= max`), array lengths (`<= 12`), and regex IDs (`^[a-zA-Z0-9_\-]+$`).
5. **E2EE Boundary**: Sensitive secrets (Binance API Key/Secret, TOTP secret) are stored solely as AES-256-GCM ciphertext in `/users/{userId}/vault/{vaultId}`.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated Read/Write**: Read `/users/userA/vault/primary` with `auth: null`.
2. **Unverified Email Bypass**: Create `/users/userA` with `auth.token.email_verified: false`.
3. **Cross-Tenant Read**: Read `/users/userB/trades/t1` authenticated as `userA`.
4. **Cross-Tenant Ownership Spoof**: Create `/users/userA/trades/t1` with `ownerId: "userB"`.
5. **Shadow / Ghost Field Injection**: Create `/users/userA` with extra field `isAdmin: true`.
6. **Immutable `createdAt` Tampering**: Update `/users/userA/workspaces/w1` with modified `createdAt`.
7. **Client Clock Backdating**: Create `/users/userA/alerts/a1` with `createdAt: Timestamp(2020-01-01)`.
8. **ID Poisoning**: Create `/users/userA/scripts/../../evil` or 200-char document ID.
9. **Resource Exhaustion (1MB String)**: Create `/users/userA/scripts/s1` with `code` > 30,000 chars.
10. **Array Overflow**: Create `/users/userA/workspaces/w1` with 50 elements in `indicators`.
11. **Type Confusion**: Update `/users/userA/alerts/a1` setting `isActive: "true"` (string instead of bool).
12. **Blanket Collection Scraping**: `list` query on `/users/userB/alerts` authenticated as `userA`.
