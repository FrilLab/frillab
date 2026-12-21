export type FetchRetryOptions = {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  maxRetries?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
};

export type FetchResult = {
  ok: boolean;
  status: number;
  headers: Headers;
  text: string;
  attempts: number;
};

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

function computeRetryDelayMs(
  headers: Headers,
  attempt: number,
  baseDelayMs: number,
): number {
  const retryAfter = headers.get('retry-after');
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(seconds * 1000, 30_000);
    }
    const targetDate = Date.parse(retryAfter);
    if (!Number.isNaN(targetDate)) {
      return Math.min(Math.max(targetDate - Date.now(), 500), 30_000);
    }
  }
  const resetHeader = headers.get('x-ratelimit-reset');
  if (resetHeader && headers.get('x-ratelimit-remaining') === '0') {
    const resetMs = Number(resetHeader) * 1000 - Date.now();
    if (Number.isFinite(resetMs) && resetMs > 0) {
      return Math.min(resetMs, 30_000);
    }
  }
  const exponential = baseDelayMs * Math.pow(2, attempt);
  const jitter = Math.floor(Math.random() * Math.min(500, exponential * 0.25));
  return Math.min(exponential + jitter, 20_000);
}

function isRetryableStatus(status: number, headers: Headers): boolean {
  if (status === 429 || status === 408 || status >= 500) return true;
  if (status === 403 && headers.get('x-ratelimit-remaining') === '0') return true;
  return false;
}

export async function fetchWithRetry(
  url: string,
  options: FetchRetryOptions = {},
): Promise<FetchResult> {
  const fetchFn = options.fetchImpl ?? fetch;
  const sleepFn = options.sleepImpl ?? defaultSleep;
  const maxRetries = options.maxRetries ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 600;
  const timeoutMs = options.timeoutMs ?? 15_000;

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchFn(url, {
        method: options.method ?? 'GET',
        headers: {
          'User-Agent': 'FrilLab-SecurityNewsPipeline/0.1 (+https://frillab.com)',
          ...options.headers,
        },
        body: options.body,
        signal: controller.signal,
      });
      const text = await response.text();
      clearTimeout(timer);

      if (response.ok) {
        return {
          ok: true,
          status: response.status,
          headers: response.headers,
          text,
          attempts: attempt + 1,
        };
      }

      if (attempt < maxRetries && isRetryableStatus(response.status, response.headers)) {
        const delayMs = computeRetryDelayMs(response.headers, attempt, baseDelayMs);
        await sleepFn(delayMs);
        continue;
      }

      return {
        ok: false,
        status: response.status,
        headers: response.headers,
        text,
        attempts: attempt + 1,
      };
    } catch (error) {
      clearTimeout(timer);
      lastError = error;
      if (attempt < maxRetries) {
        const delayMs = Math.min(baseDelayMs * Math.pow(2, attempt), 15_000);
        await sleepFn(delayMs);
        continue;
      }
    }
  }

  throw new Error(
    `HTTP request failed after ${maxRetries + 1} attempts for ${url}: ${String(lastError)}`,
  );
}

export function parseLinkNextHeader(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(',')) {
    const match = part.match(/<([^>]+)>\s*;\s*rel="next"/i);
    if (match?.[1]) return match[1];
  }
  return null;
}
