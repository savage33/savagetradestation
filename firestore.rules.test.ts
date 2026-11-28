// Dirty Dozen Verification Suite Reference for Firestore Rules
// Evaluates strict user isolation, schema validation, and anti-spoofing invariants.

export const DIRTY_DOZEN_PAYLOADS = [
  { name: 'unauthenticated-vault-read', path: '/users/userA/vault/primary', auth: null, op: 'get', expected: 'PERMISSION_DENIED' },
  { name: 'unverified-email-create', path: '/users/userA', auth: { uid: 'userA', token: { email_verified: false } }, op: 'create', expected: 'PERMISSION_DENIED' },
  { name: 'cross-tenant-trade-read', path: '/users/userB/trades/t1', auth: { uid: 'userA', token: { email_verified: true } }, op: 'get', expected: 'PERMISSION_DENIED' },
  { name: 'ownership-spoof-create', path: '/users/userA/trades/t1', auth: { uid: 'userA', token: { email_verified: true } }, data: { ownerId: 'userB' }, op: 'create', expected: 'PERMISSION_DENIED' },
  { name: 'shadow-field-injection', path: '/users/userA', auth: { uid: 'userA', token: { email_verified: true } }, data: { isAdmin: true }, op: 'create', expected: 'PERMISSION_DENIED' },
  { name: 'immutable-created-at-tamper', path: '/users/userA/workspaces/w1', auth: { uid: 'userA', token: { email_verified: true } }, op: 'update', expected: 'PERMISSION_DENIED' },
  { name: 'backdated-timestamp', path: '/users/userA/alerts/a1', auth: { uid: 'userA', token: { email_verified: true } }, op: 'create', expected: 'PERMISSION_DENIED' },
  { name: 'path-id-poisoning', path: '/users/userA/scripts/bad$id', auth: { uid: 'userA', token: { email_verified: true } }, op: 'create', expected: 'PERMISSION_DENIED' },
  { name: 'oversized-script-payload', path: '/users/userA/scripts/s1', auth: { uid: 'userA', token: { email_verified: true } }, op: 'create', expected: 'PERMISSION_DENIED' },
  { name: 'indicator-array-overflow', path: '/users/userA/workspaces/w1', auth: { uid: 'userA', token: { email_verified: true } }, op: 'create', expected: 'PERMISSION_DENIED' },
  { name: 'type-confusion-alert', path: '/users/userA/alerts/a1', auth: { uid: 'userA', token: { email_verified: true } }, op: 'update', expected: 'PERMISSION_DENIED' },
  { name: 'cross-tenant-list-scrape', path: '/users/userB/alerts', auth: { uid: 'userA', token: { email_verified: true } }, op: 'list', expected: 'PERMISSION_DENIED' },
] as const;
