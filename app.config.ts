import { execSync } from 'node:child_process';
import type { ConfigContext, ExpoConfig } from 'expo/config';

const git = (args: string) => {
  try {
    return execSync(`git ${args}`).toString().trim();
  } catch {
    return 'unknown';
  }
};

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...(config as ExpoConfig),
  // タグから指定されたら上書き、なければ app.json の値
  version: process.env.APP_VERSION || config.version,
  extra: {
    ...config.extra,
    branch: process.env.GIT_BRANCH || git('rev-parse --abbrev-ref HEAD'),
    commit: (process.env.GIT_COMMIT || git('rev-parse HEAD')).slice(0, 7),
  },
  plugins: [
    "expo-asset"
  ]
});
