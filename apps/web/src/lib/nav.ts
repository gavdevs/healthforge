// The dashboard's bottom navigation — one entry per live page. P2 adds the
// weekly Check-in (the review surface); Recipes stays a placeholder until P5.
export const NAV_PAGES = [
  { to: '/diary', label: 'Diary' },
  { to: '/checkin', label: 'Check-in' },
  { to: '/plans', label: 'Plans' },
  { to: '/progress', label: 'Progress' },
  { to: '/recipes', label: 'Recipes' },
] as const;

export type NavPage = (typeof NAV_PAGES)[number];
export type NavPath = NavPage['to'];
