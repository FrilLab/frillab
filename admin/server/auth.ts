import { ApiError } from './errors';

export type Identity = {
  /** Stored in history and audit entries. */
  id: string;
  role: 'admin' | 'automation';
};
export interface Authenticator {
  identify(request: Request): Promise<Identity | null>;
  /** Present only for the local key login. Cloudflare Access handles sign-in itself. */
  login?(key: string): Promise<string | null>;
  logout?: string;
}

const b64url = (value: string) =>
  Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/**
 * Verifies the Cloudflare Access assertion on every request. Relying on Access to
 * sit in front is not enough: a route added later could bypass it.
 */
export class AccessAuthenticator implements Authenticator {
  private keys = new Map<string, CryptoKey>();
  private fetchedAt = 0;
  constructor(
    private readonly options: {
      team: string;
      audience: string;
      admins: string[];
      automationClients: string[];
      fetch?: typeof fetch;
      now?: () => number;
    },
  ) {}

  private async key(kid: string) {
    const now = (this.options.now ?? Date.now)();
    const age = now - this.fetchedAt;
    // Refresh hourly, or on an unknown key at most once a minute.
    if (age > 3_600_000 || (!this.keys.has(kid) && age > 60_000)) {
      const response = await (this.options.fetch ?? fetch)(
        `https://${this.options.team}.cloudflareaccess.com/cdn-cgi/access/certs`,
      );
      if (!response.ok) throw new ApiError(503, 'auth.unavailable');
      const { keys } = (await response.json()) as { keys: (JsonWebKey & { kid: string })[] };
      const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
      this.keys = new Map(
        await Promise.all(
          keys.map(async (jwk) => [jwk.kid, await crypto.subtle.importKey('jwk', jwk, algorithm, false, ['verify'])] as const),
        ),
      );
      this.fetchedAt = now;
    }
    return this.keys.get(kid);
  }

  async identify(request: Request): Promise<Identity | null> {
    const token = request.headers.get('cf-access-jwt-assertion');
    const parts = token?.split('.');
    if (parts?.length !== 3) return null;
    let claims: { iss?: string; aud?: string | string[]; exp?: number; nbf?: number; email?: string; common_name?: string };
    try {
      const header = JSON.parse(text(b64url(parts[0]))) as { alg?: string; kid?: string };
      if (header.alg !== 'RS256' || !header.kid) return null;
      const key = await this.key(header.kid);
      if (!key) return null;
      const signed = new TextEncoder().encode(parts[0] + '.' + parts[1]);
      if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url(parts[2]), signed))) return null;
      claims = JSON.parse(text(b64url(parts[1])));
    } catch (error) {
      if (error instanceof ApiError) throw error;
      return null;
    }
    const now = (this.options.now ?? Date.now)() / 1000;
    if (
      claims.iss !== `https://${this.options.team}.cloudflareaccess.com` ||
      ![claims.aud].flat().includes(this.options.audience) ||
      !claims.exp || claims.exp <= now ||
      (claims.nbf && claims.nbf > now + 60)
    )
      return null;
    // The allowlist is checked here too, so a loose Access policy grants nothing.
    const email = claims.email?.toLowerCase();
    if (email) return this.options.admins.includes(email) ? { id: email, role: 'admin' } : null;
    if (claims.common_name && this.options.automationClients.includes(claims.common_name))
      return { id: 'automation:' + claims.common_name.slice(0, 12), role: 'automation' };
    return null;
  }
}

async function hmac(secret: string, value: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value)));
  return Array.from(signature, (b) => b.toString(16).padStart(2, '0')).join('');
}
/** Comparing MACs of both values keeps the comparison time independent of the secret. */
const sameSecret = async (secret: string, a: string, b: string) =>
  (await hmac(secret, a)) === (await hmac(secret, b));

/** Single-key login for local development. The production Worker never constructs it. */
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
  async login(key: string) {
    if (!(await sameSecret(this.options.adminKey, key, this.options.adminKey))) return null;
    const lifetime = this.options.sessionSeconds ?? 8 * 3600;
    const expires = String(this.now + lifetime);
    const value = expires + '.' + (await hmac(this.options.adminKey, 'session:' + expires));
    return `${LocalAuthenticator.cookie}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${lifetime}`;
  }
  async identify(request: Request): Promise<Identity | null> {
    const bearer = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
    if (bearer)
      return this.options.automationToken && (await sameSecret(this.options.adminKey, bearer, this.options.automationToken))
        ? { id: 'automation:local', role: 'automation' }
        : null;
    const value = new RegExp(`(?:^|; )${LocalAuthenticator.cookie}=(\\d+)\\.([0-9a-f]{64})(?:;|$)`).exec(
      request.headers.get('cookie') ?? '',
    );
    if (!value || Number(value[1]) <= this.now) return null;
    return value[2] === (await hmac(this.options.adminKey, 'session:' + value[1]))
      ? { id: 'local-admin', role: 'admin' }
      : null;
  }
}

export interface RateLimiter {
  /** Returns false when `key` has used up its allowance. */
  take(key: string): Promise<boolean>;
}
export class MemoryRateLimiter implements RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  constructor(
    private readonly limit = 30,
    private readonly windowMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}
  async take(key: string) {
    const now = this.now();
    if (this.hits.size > 10_000) this.hits.clear();
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
      return true;
    }
    return ++entry.count <= this.limit;
  }
}
