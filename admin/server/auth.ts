import { ApiError } from './errors';

/** Who the identity provider says this is. What they may do is decided by the users table. */
export type Principal = {
  provider: 'access' | 'access-service' | 'local';
  /** The provider's permanent ID. An email address can be reassigned, this cannot. */
  subject: string;
  email: string | null;
};
export interface Authenticator {
  identify(request: Request): Promise<Principal | null>;
  /** Page that ends the session, when the provider has one. */
  signOutUrl?: string;
  /** Present only for the local key login. Cloudflare Access handles sign-in itself. */
  login?(key: string, user: string): Promise<string | null>;
  /** Cookie that ends a local session. */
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
  readonly signOutUrl = '/cdn-cgi/access/logout';
  private keys = new Map<string, CryptoKey>();
  private fetchedAt = 0;
  constructor(
    private readonly options: {
      /** `<team>.cloudflareaccess.com` */
      teamDomain: string;
      audience: string;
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
        `https://${this.options.teamDomain}/cdn-cgi/access/certs`,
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

  async identify(request: Request): Promise<Principal | null> {
    const token = request.headers.get('cf-access-jwt-assertion');
    const parts = token?.split('.');
    if (parts?.length !== 3) return null;
    let claims: { iss?: string; aud?: string | string[]; exp?: number; nbf?: number; sub?: string; email?: string; common_name?: string };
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
      claims.iss !== `https://${this.options.teamDomain}` ||
      ![claims.aud].flat().includes(this.options.audience) ||
      !claims.exp || claims.exp <= now ||
      (claims.nbf && claims.nbf > now + 60)
    )
      return null;
    const email = claims.email?.toLowerCase();
    if (email && claims.sub) return { provider: 'access', subject: claims.sub, email };
    // Service tokens carry their client ID here, and neither an email nor a subject.
    if (!email && claims.common_name) return { provider: 'access-service', subject: claims.common_name, email: null };
    return null;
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
