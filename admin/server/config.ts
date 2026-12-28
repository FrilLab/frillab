/** An origin without a path, so it can be compared and joined safely. */
const origin = /^https:\/\/[a-z0-9.-]+$/;
const bindings = ['ASSETS', 'DB', 'MEDIA_BUCKET', 'RATE_LIMITER'];
const settings: Record<string, RegExp> = {
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: /^[a-z0-9-]+\.cloudflareaccess\.com$/,
  CLOUDFLARE_ACCESS_AUD: /^[0-9a-f]{64}$/,
  SITE_URL: origin,
  CMS_URL: origin,
};
/** Settings of the local test sign-in. Seeing one here means a development setup reached production. */
const localOnly = ['LOCAL_AUTH', 'LOCAL_ADMIN_KEY', 'AUTOMATION_TOKEN'];

/** Names of settings that are missing, malformed or must not exist. */
export const misconfigured = (env: Record<string, unknown>) => [
  ...bindings.filter((name) => !env[name]),
  ...Object.entries(settings).filter(([name, pattern]) => typeof env[name] !== 'string' || !pattern.test(env[name] as string)).map(([name]) => name),
  ...localOnly.filter((name) => name in env),
];
