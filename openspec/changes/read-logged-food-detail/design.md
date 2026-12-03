## Context

The meal trace already reveals saved rows; it does not need a second meal selector. Day and meal coverage, Target Line rendering and the whole-product redesign have their own workstreams.

## Goals / Non-Goals

Deliver one read-first web label and preserve the context it opened from. Do not redesign targets, logging, recents, meal copy or native Light Phone screens.

## Decisions

- Fetch one read-only diary record by date and entry ID. Use the saved row and snapshot only, not the current catalog. Scale saved micros by logged grams; do not add the vector to every row of a day response.
- Capture provider, provider reference and snapshot time for new food logs and capture time for new manual logs. Copy preserves these fields; old snapshots show only what they know. Do not substitute the day date, copy creation time, or a mutable catalog record.
- Use the existing per-entry carbohydrate calculation, correcting the guard for an explicitly excluded, unreported fiber value. Keep strict aggregate schemas and summation unchanged. Resolve the `c_c43faff9fe` integration where it touches the same diary route and service; retain its separate coverage/subtotal fields and check both cards' synthetic cases after integration. Mixed/as-reported totals, target comparability and the compact fourth macro column are not delivered by this item-only change.
- Make the label an accessible modal whose URL preserves browser Back. Keep the day mounted. Edit is a separate mode; dismissed edits return to the label. Phone-width web uses the full viewport and labelled rows; no native client changes.

## Follow-up acceptance — not implemented here

- **Search and portion:** on keyboard and touch, Add to Lunch opens meal-scoped recents for an empty query; all recents, search and manual quick-add remain explicit. Distinguish synthetic raw/cooked hits before confirming. For a new weighed food, select decimal grams by default; offer named units only with a stored conversion and remember the last unit per exact food. Show identity, portion preview and destination. Cancel or failed search writes nothing; explicit save, double activation and retry yield one entry. Add another preserves date/meal and shows pending state.
- **Recents and repeat:** select a recent food or copy a single entry or meal to a visible day/meal with item count and confirmation. Preserve saved amounts, basis, provenance and omissions even after the food changes. Cancel adds nothing, retry cannot duplicate, and undo is clear where supported.
- **Manual logging:** Quick add calories requires kcal; optional nutrients begin blank, typed zero stays reported, and omitted values never become zero. Verify save/retry/cancel with different meals.
- **Aggregate integration and parity:** use the partial and mixed-basis fixtures from the diary research after integrating the Target Line hotfix. Check independent contributor counts, strict readers, no false exact remaining amount, goal source by date and no implicit net goal. Verify native item navigation only on the exact changed APK with synthetic records; separately test screen reader output and failed versus empty reads.
