## 1. Phone workflow

- [x] Wire Today and Plan to selected sessions; verify rest, missing-plan, stale and completed states.
- [x] Implement ordered exercise details and separate, wheel-friendly actual-reps inputs, including the one-set case.

## 2. Logging

- [x] Integrate with existing workout endpoints, preserve compatible set metadata, and document any minimal API change required.
- [x] Preserve drafts and prove partial, saved, failed and retried sessions are represented honestly without duplicate logs.

## 3. Verification

- [x] Run strict OpenSpec, relevant server/native tests, lint, SDK dependency validation and debug assembly; run full gates for any shared/API changes.
- [x] Exercise Today to workout to save on the LP3 emulator against a disposable fixture; verify 19 and 16 round-trip into the web/API log, blank sets stay absent, and draft recovery works; capture screenshots and exact candidate SHA.
