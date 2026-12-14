// Shared utility functions. Trend-weight math (spec §7, trend only — the
// expenditure engine is P2), calendar-date helpers, per-100g nutrient math,
// and the P18 band force curve live here so the API, the web, and the tests
// all use the identical implementation.
export * from './bandForce';
export * from './bandLadder';
export * from './bands';
export * from './bands';
export * from './carbohydrates';
export * from './dailyValues';
export * from './dates';
export * from './effort';
export * from './engine';
export * from './muscleTaxonomy';
export * from './nutrition';
export * from './quantityParse';
export * from './trendWeight';
export * from './units';
export * from './workouts';
