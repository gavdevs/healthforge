# Tasks — add-diary-entry-editing

Implementation card. Synthetic fixtures only: no write to the owner's live server. Node 22:
`PATH="/usr/sbin:/usr/bin:$PATH"`.

## 1. Shared contracts

- [ ] 1.1 `UpdateEntrySchema`: for quick entries, optional `name`, `date`, `mealType`, `kcal`,
      `proteinG`, `carbsG`, `fatG`, `fiberG`, `sugarG`, `sodiumMg`, `sugarAlcoholG`, `includesFiber`,
      `includesSugarAlcohols`, `micros`, `expectedRevision`; `quantity` still refused on quick. Keep
      the food-entry shape byte-compatible with today's callers.
- [ ] 1.2 New `RelinkEntrySchema` `{ id, foodId, quantity, confirm?, expectedRevision? }` and
      `DeleteEntrySchema` unchanged on the wire (the MCP layer enforces `confirm`).

## 2. Service

- [ ] 2.1 `updateEntry` quick branch: patch the snapshot's `quickNutrition`, recompute the entry's
      stored totals, stamp `editedAt` and `revision`; never touch `quantity_kind`.
- [ ] 2.2 `relinkEntry`: refuse a food-backed entry; build the snapshot from the food row (same
      builder `logFood` uses, so micros/carb basis/provenance match), store `promotedFrom`, keep
      `date`, `meal_type` and `id`.
- [ ] 2.3 Revision guard: when `expectedRevision` is supplied and differs from the stored revision,
      return a conflict error naming both revisions and write nothing. An identical replay against the
      current revision returns the entry with `applied: false`.
- [ ] 2.4 `copy_meal` / `copy_day` service functions are reused as-is; the MCP tool only counts what
      it created.

## 3. MCP surface

- [ ] 3.1 `get_diary_day`, `get_diary_entry`, `update_diary_entry`, `relink_entry`,
      `delete_diary_entry`, `copy_meal`, `copy_day`. Confirmation via the P15 handler check (omit ⇒
      effect-specific `isError`), not schema validation.
- [ ] 3.2 `log_food`: add `sugarAlcoholG`, `includesFiber`, `includesSugarAlcohols`, `micros` to the
      quick path; stop defaulting `sugarG` to 0 when omitted (see `add-nutrient-presence` for the
      day-level half — here it is only the wire).
- [ ] 3.3 `docs/mcp-write-contract.md` rows; `initialize` block updated within budget; pinned tool
      count updated to the actual registered number.

## 4. Web

- [ ] 4.1 The quick-entry editor patches in place (no delete/re-add), and offers "link to a food"
      which calls `diary.relinkEntry` and shows `promotedFrom` as a collapsible "was" line.

## 5. Tests

- [ ] 5.1 Quick patch: id stable, entry count unchanged, totals updated.
- [ ] 5.2 Quick + `quantity` refused; food entry quantity path unchanged (existing tests stay green).
- [ ] 5.3 Relink: `promotedFrom` recorded, micros/scaled values equal a fresh `logFood` of the same
      food and portion; relinking a food entry refused.
- [ ] 5.4 Replay: same patch twice ⇒ one revision increment; stale `expectedRevision` ⇒ conflict and
      no write.
- [ ] 5.5 MCP: unconfirmed update/delete/relink write nothing; confirmed update leaves entry count
      unchanged; `get_diary_day` equals `diary.getDay`.
- [ ] 5.6 `log_food` quick with `sugarAlcoholG` and no sodium: stored snapshot has polyols and no
      sodium key.

## 6. Gates

```bash
export PATH="/usr/sbin:/usr/bin:$PATH"
pnpm nx run-many --target=test --all --skip-nx-cache
pnpm biome check .
pnpm tsc -p apps/api --noEmit
npx -y @fission-ai/openspec@latest validate add-diary-entry-editing --strict
```
