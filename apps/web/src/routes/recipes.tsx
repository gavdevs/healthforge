import { createFileRoute } from '@tanstack/react-router';

import { Placeholder } from '../components/Placeholder';

export const Route = createFileRoute('/recipes')({
  component: RecipesPage,
});

function RecipesPage(): React.ReactElement {
  return (
    <Placeholder
      glyph="🥘"
      title="Recipes arrive in P5"
      hint="Import a chef recipe from mealforge, map its ingredients to real foods and grams once, then log weighed portions — '412 g of the chili' becomes an exact diary entry."
    />
  );
}
