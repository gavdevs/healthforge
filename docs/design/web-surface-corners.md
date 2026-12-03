# Web surface corners

HealthForge uses **square corners (0 px)** for app-owned web surfaces and controls: cards,
panels, tables and rows, menus, dialogs and sheets, inputs, buttons, tabs, badges, chips,
and chart tooltip boxes. Apply the rule at every size and in every interaction state;
a desktop modal does not get a different radius from its narrow counterpart.

Use `rounded-ui` wherever the element needs an authored radius. It reads `--radius-ui`
from `apps/web/src/index.css`; APIs that accept only an inline style use `var(--radius-ui)`.
Already-square elements with no authored radius need no additional class. Do not add a
wildcard reset, a radius scale for surfaces, or a responsive corner override.

Keep the existing palette, borders, shadows, layout, and keyboard focus treatment. Do not
restyle browser- or OS-drawn controls such as native checkboxes, date pickers, or file picker
buttons. Icon paths and chart data marks are geometry, not UI containers: this includes the
water fill and track (`water-meter-mark`), water history bars (`water-history-mark`), and
Recharts bar caps and dots. Chart tooltip boxes are UI and are not exceptions.

This rule applies to the current web app and carries forward to the
[full-product workflow blueprint](full-product-workflows/inventory.md) (`c_a946852de9`). It
preserves Target Line and the [logged-food detail](../../openspec/changes/read-logged-food-detail/specs/food-diary/spec.md)
flow; it does not implement the blueprint's navigation, workout, Coach, or Light Phone changes.

`pnpm lint` guards the rule against new Tailwind radius utilities and literal CSS or JSX
radii (`node scripts/check-web-corners.mjs` runs the corner check alone). For visual review, compare at
1440 and 390 CSS px with a logged meal, an active nutrition plan and workout, and the recipe
bridge enabled. Open a logged-food label with Enter and close it with Escape; verify the
outline and return to the same row. Open food search, amount and edit, recipe mapping, and a
progress photo. Inspect the rendered outer and nested corners, including the chart tooltip
on hover, without changing the browser controls or plotted marks.
