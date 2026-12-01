/**
 * Extends app.json. The web build is served from GitHub Pages under /<repo>/web, so the
 * base URL is injected only for that build (EXPO_BASE_URL); native builds are unaffected.
 */
module.exports = ({ config }) => ({
  ...config,
  experiments: {
    ...config.experiments,
    ...(process.env.EXPO_BASE_URL ? { baseUrl: process.env.EXPO_BASE_URL } : {}),
  },
});
