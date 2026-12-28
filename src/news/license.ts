import type { License } from '../../news/schema';

/** The deed that explains the terms. Reserved rights have none. */
export const licenseUrl: Partial<Record<License, string>> = {
  'CC0-1.0': 'https://creativecommons.org/publicdomain/zero/1.0/',
  'CC-BY-4.0': 'https://creativecommons.org/licenses/by/4.0/',
};
