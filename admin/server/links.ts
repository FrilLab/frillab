import type { Issue } from '../../news/document';

export interface LinkChecker {
  check(urls: string[]): Promise<Issue[]>;
}
/** Performs one request without following redirects. Returns null for a refused address. */
export type Probe = (url: URL, method: 'HEAD' | 'GET', signal: AbortSignal) => Promise<{ status: number; location: string | null } | null>;

const MAX_LINKS = 30;
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 6_000;

/** True for addresses that must never be reachable from a server-side request. */
export function isPrivateAddress(address: string): boolean {
  const ip = address.toLowerCase().replace(/^\[|\]$/g, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip)?.[1];
  const v4 = (mapped ?? ip).split('.').map(Number);
  if (v4.length === 4 && v4.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    const [a, b] = v4;
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || b === 0)) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  // Only global unicast IPv6 is public; this also refuses ::1, fc00::/7, fe80::/10 and mapped forms.
  return !/^[23][0-9a-f]{3}:/.test(ip) || ip.startsWith('2002:') || ip.startsWith('2001:0:') || ip.startsWith('2001::');
}

export function allowedUrl(value: string): URL | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const host = url.hostname;
  const literal = /^[\d.]+$/.test(host) || host.startsWith('[');
  if (
    !['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port || literal ||
    !host.includes('.') || /\.(?:local|localhost|internal|intranet|lan|home|corp|arpa)\.?$/i.test(host)
  )
    return null;
  return url;
}

/**
 * Reports whether links answer. That says nothing about whether a source supports
 * a claim, so a reachable link is never presented as a verified source.
 */
export class HttpLinkChecker implements LinkChecker {
  constructor(private readonly probe: Probe) {}

  private async status(value: string): Promise<number | 'refused' | 'unreachable'> {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    try {
      for (const method of ['HEAD', 'GET'] as const) {
        let url = allowedUrl(value);
        for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
          const response = url && (await this.probe(url, method, signal));
          if (!url || !response) return 'refused';
          if (response.status < 300 || response.status >= 400 || !response.location) {
            // Some servers reject HEAD; ask again before calling a page missing.
            if (method === 'HEAD' && response.status >= 400) break;
            return response.status;
          }
          url = allowedUrl(new URL(response.location, url).href);
        }
      }
      return 'unreachable';
    } catch {
      return 'unreachable';
    }
  }

  async check(urls: string[]): Promise<Issue[]> {
    const issues: Issue[] = [];
    const queue = urls.slice(0, MAX_LINKS);
    if (urls.length > MAX_LINKS) issues.push({ code: 'link.unchecked', level: 'warning', detail: String(urls.length - MAX_LINKS) });
    const work = async () => {
      for (let url = queue.shift(); url; url = queue.shift()) {
        const status = await this.status(url);
        if (status === 404 || status === 410) issues.push({ code: 'link.broken', level: 'error', detail: url });
        else if (status === 'refused') issues.push({ code: 'link.refused', level: 'error', detail: url });
        else if (status === 'unreachable' || status >= 400) issues.push({ code: 'link.unconfirmed', level: 'warning', detail: url });
      }
    };
    await Promise.all(Array.from({ length: 5 }, work));
    return issues;
  }
}

/** Workers cannot reach private networks; the URL rules above still apply to every hop. */
export const fetchProbe: Probe = async (url, method, signal) => {
  const response = await fetch(url, { method, redirect: 'manual', signal, headers: { 'user-agent': 'FrilLab-LinkCheck' } });
  await response.body?.cancel();
  return { status: response.status, location: response.headers.get('location') };
};
