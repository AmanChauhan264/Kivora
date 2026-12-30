const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');
const exclusionList = require('metro-config/src/defaults/exclusionList');

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

// Include shared workspace packages + pnpm store (required for Metro SHA-1 hashing)
config.watchFolders = [
  path.resolve(monorepoRoot, 'packages/types'),
  path.resolve(monorepoRoot, 'packages/ui'),
  path.resolve(monorepoRoot, 'packages/validation'),
  path.resolve(monorepoRoot, 'node_modules/.pnpm'),
];

config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(monorepoRoot, 'node_modules'),
];

config.resolver.unstable_enableSymlinks = true;
config.resolver.unstable_enablePackageExports = false;

// Cross-platform regexes that avoid metro-config's Windows character-class escape bug
const sep = path.sep === '\\' ? '\\\\' : '\\/';
config.resolver.blockList = exclusionList([
  new RegExp(`apps${sep}(backend|seller-web|admin-web)${sep}.*`),
  new RegExp(`${sep}\\.next${sep}.*`),
  new RegExp(`${sep}\\.turbo${sep}.*`),
  new RegExp(`${sep}\\.git${sep}.*`),
  new RegExp(`${sep}coverage${sep}.*`),
]);

config.maxWorkers = 2;

module.exports = config;
