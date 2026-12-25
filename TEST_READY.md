# E2E Test Suite Ready

## Test Runner
- Command: `npm --prefix backend-v2 test`
- Expected: all tests pass with exit code 0 (11/11 Suites Passed, 268/268 Test Cases Passed)

## Build Validation
- Backend Build: `npm --prefix backend-v2 run build` (tsc, exit code 0)
- Frontend Build: `npm --prefix frontend-v2 run build` (next build, exit code 0)

## Coverage Summary
| Tier | Count | Description |
|------|------:|-------------|
| 1. Feature Coverage | 68 | Happy-path coverage across F1-F11 (≥5 per feature) |
| 2. Boundary & Corner | 25 | Edge cases, past date rejection, invalid status, unauthenticated, non-string safety |
| 3. Cross-Feature | 12 | Pairwise combinations, state transitions (going/busy/none), multi-member concurrency |
| 4. Real-World Application | 5 | End-to-end full scenarios (creation, RSVP, QR check-in, past lock, zero regression) |
| **Total** | **268** | **100% Pass Rate across 11 Suites** |

## Feature Checklist
| Feature | Tier 1 | Tier 2 | Tier 3 | Tier 4 | Status |
|---------|:------:|:------:|:------:|:------:|:------:|
| F1: Mobile Dashboard Tab Switchers | 5 | 5 | ✓ | ✓ | PASS |
| F2: Mobile Dashboard Action Buttons | 5 | 5 | ✓ | ✓ | PASS |
| F3: SongLibrary & Repertoire Mobile Tabs | 5 | 5 | ✓ | ✓ | PASS |
| F4: Rehearsal RSVP Schema & Endpoints | 6 | 6 | ✓ | ✓ | PASS |
| F5: Rehearsal In-App Notification | 6 | 4 | ✓ | ✓ | PASS |
| F6: Rehearsal Single Retrieval API | 6 | 5 | ✓ | ✓ | PASS |
| F7: Backend Past Date Lock | 10 | 5 | ✓ | ✓ | PASS |
| F8: Dedicated Admin Page `/rehearsals/[id]` | 5 | 5 | ✓ | ✓ | PASS |
| F9: Dynamic QR & Token / Link Copy | 5 | 5 | ✓ | ✓ | PASS |
| F10: Member RSVP UI & Past Lock UI | 5 | 5 | ✓ | ✓ | PASS |
| F11: End-to-End Verification & Zero Regression | 10 | 5 | ✓ | ✓ | PASS |

## Test Suite Architecture
- **Suite 1**: Finance & Reconciliation Suite (5 tests)
- **Suite 2**: Auth & RBAC Token Suite (11 tests)
- **Suite 3**: Rehearsal & Attendance Discipline Suite (25 tests)
- **Suite 4**: Show Lifecycle & Salary Split Matrix Suite (9 tests)
- **Suite 5**: Bank Webhook & Currency Sanitization Suite (7 tests)
- **Suite 6**: Auth Middleware & Role Guards Suite (16 tests)
- **Suite 7**: Client Pure Domain Logic & Transposition Suite (76 tests, includes real JSX file bindings for F1-F3)
- **Suite 8**: Rehearsal RSVP, In-App Notifications, Single Retrieval & Past Lock Suite (71 tests, covers Tiers 1-4)
- **Suite 9**: QA Remediation Regression Suite (18 tests covering R1-R5 security, RBAC, IDOR, server-side fines, Asia/Ho_Chi_Minh timezone & overnight lock)
- **Suite 10**: Security Hardening Regression Suite (18 tests covering P1-P3: `POST /api/finance` admin RBAC & validation, Dashboard `qrToken` redaction, `STRICT_ENV` fail-fast `JWT_SECRET`, upload MIME+extension allowlist & relative paths, `user.controller` self-protection & `tokenVersion` revocation)
- **Suite 11**: Google Sign-In (ID Token Flow) Regression Suite (12 tests covering `POST /api/auth/google`, `email_verified`, `GOOGLE_ALLOWED_DOMAINS`, account linking, lockout reset, RBAC blocks, auto-register pending approval, admin notification & username collision handling)
