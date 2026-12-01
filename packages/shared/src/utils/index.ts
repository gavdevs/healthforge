// Shared utility functions. Trend-weight math (spec §7, trend only — the
// expenditure engine is P2), calendar-date helpers, and per-100g nutrient
// math live here so the API, the web, and the tests all use the identical
// implementation.
export * from './dailyValues';
export * from './dates';
export * from './engine';
export * from './nutrition';
export * from './quantityParse';
export * from './trendWeight';
export * from './units';
export * from './workouts';
