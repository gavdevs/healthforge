# Guided workouts on Light Phone III

## Why

The shipped Plan view summarizes workouts but does not let the owner open today's prescription or record actual repetitions. The web guided logger and existing workout API already have the relevant contracts.

## What changes

- Make today's session reachable directly from Today, and allow opening individual scheduled sessions from Plan.
- Show the actual prescription and provide a wheel-friendly editor for one actual-reps row per prescribed set. Keep targets visually separate; no assumed completion.
- Save through the planned-session workout endpoint; preserve unsent drafts and surface save status honestly.
- Keep this separate from P15, the weight-unit hotfix, and APK release. No new plan engine, timers, or redesign of web workouts.
