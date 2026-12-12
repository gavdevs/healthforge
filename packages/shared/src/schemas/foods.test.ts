import { describe, expect, it } from 'vitest';

import { CustomFoodInputSchema, UpdateCustomFoodSchema } from './foods';

// The custom-food write contract's two fences: a clientRef is a stable vendor
// slug (so the retry key cannot be arbitrary text), and a citation is a real
// http(s) page (so `label` provenance always names something checkable).

const base = {
  name: 'Pulehu Chicken',
  per100g: { kcal: 150, proteinG: 26, fatG: 6, sodiumMg: 380 },
};

describe('CustomFoodInputSchema citation fields', () => {
  it('accepts a lowercase vendor slug and defaults provenance to user', () => {
    const parsed = CustomFoodInputSchema.parse({
      ...base,
      clientRef: 'mobettahs:pulehu-chicken-4oz',
      portions: [{ name: '4 oz', grams: 113 }],
    });
    expect(parsed.clientRef).toBe('mobettahs:pulehu-chicken-4oz');
    expect(parsed.provenance).toBe('user');
    expect(parsed.portions).toEqual([{ name: '4 oz', grams: 113 }]);
  });

  it('refuses clientRefs outside the slug charset or the 1–64 length', () => {
    for (const clientRef of ['Mobettahs:chicken', 'mobettahs chicken', '', 'a'.repeat(65)]) {
      expect(CustomFoodInputSchema.safeParse({ ...base, clientRef }).success).toBe(false);
    }
    expect(CustomFoodInputSchema.safeParse({ ...base, clientRef: 'a'.repeat(64) }).success).toBe(
      true,
    );
  });

  it('accepts only an http(s) sourceUrl, and never more than 500 chars', () => {
    for (const sourceUrl of ['https://mobettahs.example/nutrition', 'http://example.com/x']) {
      expect(CustomFoodInputSchema.safeParse({ ...base, sourceUrl }).success).toBe(true);
    }
    for (const sourceUrl of [
      'ftp://example.com/panel',
      'mobettahs.example',
      'javascript:alert(1)',
      `https://example.com/${'a'.repeat(490)}`,
    ]) {
      expect(CustomFoodInputSchema.safeParse({ ...base, sourceUrl }).success).toBe(false);
    }
  });

  it('refuses label provenance without a citation and accepts it with one', () => {
    const missing = CustomFoodInputSchema.safeParse({ ...base, provenance: 'label' });
    expect(missing.success).toBe(false);
    if (missing.success) throw new Error('expected the uncited label to fail');
    expect(missing.error.issues[0]?.message).toContain('sourceUrl');

    const cited = CustomFoodInputSchema.safeParse({
      ...base,
      provenance: 'label',
      sourceUrl: 'https://mobettahs.example/nutrition',
    });
    expect(cited.success).toBe(true);
  });
});

describe('UpdateCustomFoodSchema citation fields', () => {
  const update = { ...base, id: 12 };

  it('leaves an omitted provenance absent so the stored tier can survive', () => {
    const parsed = UpdateCustomFoodSchema.parse(update);
    expect(parsed.provenance).toBeUndefined();
  });

  it('still refuses an explicit label flip without a citation', () => {
    expect(UpdateCustomFoodSchema.safeParse({ ...update, provenance: 'label' }).success).toBe(
      false,
    );
  });
});
