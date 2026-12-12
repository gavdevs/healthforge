# Tasks — add-custom-food-micros

## 1. Schema and validation

- [x] `CustomFoodInputSchema`: optional `micros` in the existing `MicroVector` shape; unknown keys
      refused, units preserved
- [x] `foods.createCustom` stores it verbatim; `nutrientCount` counts core + micros as it does for
      other sources

## 2. Logging

- [x] logging a custom food writes an entry snapshot with the whole vector (the existing
      `snapshotOfFood` path should already do it — prove it with a test, do not assume)
- [x] the entry is food-backed, not `quantityKind: "quick"`

## 3. MCP

- [x] `create_custom_food` accepts the same optional vector; one test through the MCP surface

## 4. Tests

- [x] create with micros → `foods.searchLocal` returns them
- [x] log it → `device.days` returns the same micros and `quantityKind: "grams"`
- [x] create without micros → unchanged behaviour

## 5. Gates

```bash
export PATH="/usr/sbin:/usr/bin:$PATH"
pnpm nx run-many --target=test --all --skip-nx-cache
pnpm biome check .
pnpm tsc -p apps/api --noEmit
npx -y @fission-ai/openspec@latest validate add-custom-food-micros --strict
```
