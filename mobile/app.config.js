// app.json plus the one thing that must not be in it: this repository is public, so the
// Firebase file lives on the Expo account as GOOGLE_SERVICES_JSON and arrives as a path.
module.exports = ({ config }) => ({
  ...config,
  android: { ...config.android, ...(process.env.GOOGLE_SERVICES_JSON ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON } : {}) },
});
