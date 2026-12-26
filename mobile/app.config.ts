import type { ConfigContext, ExpoConfig } from 'expo/config';

type BuildEnvironment = Record<string, string | undefined>;

function requirePublicApi(value: string | undefined) {
  const api = URL.canParse(value ?? '') ? new URL(value!) : null;
  if (
    !api ||
    api.protocol !== 'https:' ||
    api.username ||
    api.password ||
    api.search ||
    api.hash ||
    api.pathname !== '/api/v1' ||
    !api.hostname.includes('.') ||
    /^(?:\d{1,3}\.){3}\d{1,3}$/.test(api.hostname) ||
    api.hostname.includes(':') ||
    /(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(api.hostname)
  )
    throw new Error('EXPO_PUBLIC_API_URL must be a public HTTPS /api/v1 URL.');
}

/** Android is the only native build target. Hosted builds require an approved Expo project and HTTPS API. */
export function makeAppConfig(
  config: ExpoConfig,
  env: BuildEnvironment,
): ExpoConfig {
  if (env.EAS_BUILD_PLATFORM && env.EAS_BUILD_PLATFORM !== 'android')
    throw new Error('CampusHR native builds support Android only.');

  const androidConfig: ExpoConfig = { ...config, platforms: ['android'] };
  delete androidConfig.ios;

  const variant = env.APP_VARIANT;
  if (!variant || variant === 'local') {
    if (env.EAS_BUILD_PROFILE?.startsWith('staging'))
      throw new Error('APP_VARIANT=staging is required for staging builds.');
    if (env.EAS_BUILD_PROFILE?.startsWith('production'))
      throw new Error(
        'APP_VARIANT=production is required for production builds.',
      );
    // Gradle and Metro set NODE_ENV=production for a release build. Without this
    // check it would quietly use localhost. APP_VARIANT=local opts out on purpose.
    if (!variant && env.NODE_ENV === 'production')
      requirePublicApi(env.EXPO_PUBLIC_API_URL);
    return androidConfig;
  }
  if (variant !== 'staging' && variant !== 'production')
    throw new Error('Unsupported APP_VARIANT.');

  function required(key: string) {
    const value = env[key]?.trim();
    if (!value) throw new Error(`${key} is required for ${variant} builds.`);
    return value;
  }
  const owner = env.EXPO_ACCOUNT_OWNER?.trim() || config.owner;
  if (!owner)
    throw new Error(`EXPO_ACCOUNT_OWNER is required for ${variant} builds.`);
  const projectId =
    env.EXPO_PUBLIC_EXPO_PROJECT_ID?.trim() || config.extra?.eas?.projectId;
  if (
    !projectId ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(projectId)
  )
    throw new Error(
      'EXPO_PUBLIC_EXPO_PROJECT_ID must be the approved project UUID.',
    );
  requirePublicApi(required('EXPO_PUBLIC_API_URL'));

  const isStaging = variant === 'staging';
  return {
    ...androidConfig,
    name: isStaging ? 'CampusHR Staging' : 'CampusHR',
    owner,
    scheme: isStaging ? 'campushr-staging' : 'campushr',
    android: {
      ...config.android,
      package: 'in.jcet.campushr',
    },
    updates: { ...config.updates, enabled: false },
    extra: {
      ...config.extra,
      appVariant: variant,
      eas: { ...config.extra?.eas, projectId },
    },
  };
}

export default ({ config }: ConfigContext): ExpoConfig => {
  if (!config.name || !config.slug)
    throw new Error('app.json must define the CampusHR name and slug.');
  return makeAppConfig(
    { ...config, name: config.name, slug: config.slug },
    process.env,
  );
};
