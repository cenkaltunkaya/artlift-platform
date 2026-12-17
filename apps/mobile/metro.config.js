// Monorepo (pnpm) için Metro ayarı. Expo SDK 52+ çalışma alanlarını kendisi tanır (watchFolders, nodeModulesPaths,
// sembolik bağlantılar, paket `exports` alanı); bu yüzden varsayılan ayar yeterlidir. Expo'nun önerdiği değerlerin
// üzerine yazmayın (expo-doctor uyarır). Ayrıntı: https://docs.expo.dev/guides/monorepos/
const { getDefaultConfig } = require('expo/metro-config');

module.exports = getDefaultConfig(__dirname);
