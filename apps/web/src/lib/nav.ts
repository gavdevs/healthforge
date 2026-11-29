// The dashboard's placeholder navigation — one entry per P0 page. Real pages
// replace the placeholder content in place; this list is the single source
// for the bottom nav.
export const NAV_PAGES = [
  { to: '/diary', label: 'Diary' },
  { to: '/recipes', label: 'Recipes' },
  { to: '/plans', label: 'Plans' },
  { to: '/progress', label: 'Progress' },
] as const;

export type NavPage = (typeof NAV_PAGES)[number];
export type NavPath = NavPage['to'];
