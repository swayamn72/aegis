// Remote alerts need files only the owner can create, so a build without them still works.
// GOOGLE_SERVICES_JSON: path to Firebase's google-services.json (Android).
// AEGIS_APPLE_PUSH=1: only when signing with a paid Apple Developer account (iPhone).
module.exports = ({config}) => ({
  ...config,
  android: {...config.android, ...(process.env.GOOGLE_SERVICES_JSON && {googleServicesFile: process.env.GOOGLE_SERVICES_JSON})},
  plugins: config.plugins.map(plugin => Array.isArray(plugin) && plugin[0] === 'expo-notifications'
    ? [plugin[0], {...plugin[1], enableRemoteNotifications: process.env.AEGIS_APPLE_PUSH === '1'}] : plugin),
});
