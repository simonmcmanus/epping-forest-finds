/* What the app's map (and node, in the tests) has in place of the homepage's story (story.js): nothing of it. */
export const hosted = (host) => host;
export const storyApi = () => ({});
export const leader = () => ({ has: () => false, drive: () => {}, hold: () => {} });
export const story = () => ({
  on: false,
  rising: false,
  names: 1,
  ready: () => {},
  unrest: () => {},
  cows: (real) => real,
  rails: (slim) => slim,
  guard: () => {},
  step: () => false,
  release: () => {},
  dispose: () => {},
});
