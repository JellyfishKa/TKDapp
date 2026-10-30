// Expo's default Metro config, plus what the web build needs (Android is unaffected: the .wasm file is used only on web).
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
// expo-sqlite on web runs SQLite compiled to WebAssembly in a worker.
config.resolver.assetExts.push('wasm');
// The web host must send these headers (docs/web-deploy.md); the dev server sends them too, so `expo start --web` behaves like production.
config.server.enhanceMiddleware = middleware => (req, res, next) => {
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  middleware(req, res, next);
};

module.exports = config;
