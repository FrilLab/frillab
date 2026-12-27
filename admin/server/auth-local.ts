import type { Authenticator, Principal } from './auth';

async function hmac(secret: string, value: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value)));
  return Array.from(signature, (b) => b.toString(16).padStart(2, '0')).join('');
}
/** Comparing MACs of both values keeps the comparison time independent of the secret. */
const sameSecret = async (secret: string, a: string, b: string) =>
  (await hmac(secret, a)) === (await hmac(secret, b));

export const localUsers = ['admin', 'editor', 'author'] as const;

/**
 * Key login with fixed test users, for development and tests only. It lives in its
 * own file so the production bundle cannot contain it; a test checks that, and the
 * Worker also refuses to run when local settings are present.
 */
export class LocalAuthenticator implements Authenticator {
  static readonly cookie = 'frillab_admin';
  readonly logout = `${LocalAuthenticator.cookie}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;
  constructor(
    private readonly options: {
      adminKey: string;
      automationToken?: string;
      sessionSeconds?: number;
      now?: () => number;
    },
  ) {}
  private get now() {
    return Math.floor((this.options.now ?? Date.now)() / 1000);
  }
  async login(key: string, user: string) {
    if (!(localUsers as readonly string[]).includes(user) || !(await sameSecret(this.options.adminKey, key, this.options.adminKey))) return null;
    const lifetime = this.options.sessionSeconds ?? 8 * 3600;
    const expires = String(this.now + lifetime);
    const session = user + '.' + expires;
    const value = session + '.' + (await hmac(this.options.adminKey, 'session:' + session));
    return `${LocalAuthenticator.cookie}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${lifetime}`;
  }
  async identify(request: Request): Promise<Principal | null> {
    const bearer = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
    if (bearer)
      return this.options.automationToken && (await sameSecret(this.options.adminKey, bearer, this.options.automationToken))
        ? { provider: 'local', subject: 'automation', email: null }
        : null;
    const value = new RegExp(`(?:^|; )${LocalAuthenticator.cookie}=(([a-z]+)\\.(\\d+))\\.([0-9a-f]{64})(?:;|$)`).exec(
      request.headers.get('cookie') ?? '',
    );
    if (!value || Number(value[3]) <= this.now) return null;
    return value[4] === (await hmac(this.options.adminKey, 'session:' + value[1]))
      ? { provider: 'local', subject: value[2], email: value[2] + '@localhost' }
      : null;
  }
}
