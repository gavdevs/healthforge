## Design

Use P12's `settings.getUnitsDisplay` and `settings.setUnitsDisplay` directly. The phone keeps the last confirmed server value in its existing origin-scoped read cache, independent of the daily snapshot. A failed mutation does not update or queue a setting. During a mutation the selector remains on the confirmed value and prevents concurrent writes.

Keep canonical weights in the network and cache models. Capture the entry unit on opening/editing a draft, validate converted kilograms against the API range, and render from the canonical response. Keep an unchanged phone prefill tied to its original kilogram value to avoid drift from the rounded display text.

No workout rules, data migration, water, energy, food quantity, or server protocol changes.
