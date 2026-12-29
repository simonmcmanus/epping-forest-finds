/* What the app's map (and node, in the tests) has in place of the homepage's story (story.js): nothing of it. */
export const hosted = (host) => host;
export const storyApi = () => ({});
export const leader = () => ({ has: () => false, drive: () => {}, hold: () => {} });
export const story = () => ({
  on: false,
  holds: () => false,
  gives: () => false,
  near: () => {},
  names: 1,
  alone: false,
  asleep: false,
  sought: false,
  signs: [],
  waking: false,
  called: () => 1,
  ready: () => {},
  unrest: () => {},
  dress: () => {},
  apart: (h) => h,
  cows: (real) => real,
  loose: (real) => real,
  many: (real) => real,
  rails: (slim) => slim,
  train: (big) => big,
  bus: (big) => big,
  kerb: null,
  calls: (sees) => sees,
  star: (m, goal) => goal,
  guard: () => {},
  step: () => false,
  release: () => {},
  dispose: () => {},
});
