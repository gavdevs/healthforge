# Tasks — add-custom-food-micros

## 1. Schema and validation

- [ ] `CustomFoodInputSchema`: optional `micros` in the existing `MicroVector` shape; unknown keys
      refused, units preserved
- [ ] `foods.createCustom` stores it verbatim; `nutrientCount` counts core + micros as it does for
      other sources

## 2. Logging

- [ ] logging a custom food writes an entry snapshot with the whole vector (the existing
      `snapshotOfFood` path should already do it — prove it with a test, do not assume)
- [ ] the entry is food-backed, not `quantityKind: "quick"`

## 3. MCP

- [ ] `create_custom_food` accepts the same optional vector; one test through the MCP surface

## 4. Tests

- [ ] create with micros → `foods.searchLocal` returns them
- [ ] log it → `device.days` returns the same micros and `quantityKind: "grams"`
- [ ] create without micros → unchanged behaviour

## 5. Gates

```bash
export PATH="/usr/sbin:/usr/bin:$PATH"
pnpm nx run-many --target=test --all --skip-nx-cache
pnpm biome check .
pnpm tsc -p apps/api --noEmit
npx -y @fission-ai/openspec@latest validate add-custom-food-micros --strict
```
