// DNS-over-HTTPS fallback for the USDA host. Proven necessary on this box
// 2026-11-29: the OS resolver (systemd-resolved with a Tailscale scope in the
// path) returns nothing for `api.nal.usda.gov` while resolving every other
// USDA host fine; Cloudflare's DoH JSON endpoint answers from here, and the
// FDC API itself answers when connected by address. Cache per-process with a
// TTL so the DoH round trip is paid at most once per interval.

export interface DoHResolver {
  /** A-record addresses, or null when DoH could not resolve. */
  resolve(host: string): Promise<string[] | null>;
  /** inspection/testing hook */
  cachedFor(host: string): { ips: string[]; expiresAt: number } | undefined;
}

interface CachedEntry {
  ips: string[];
  expiresAt: number;
}

export interface DoHOptions {
  fetchImpl?: typeof fetch;
  /** default https://cloudflare-dns.com */
  baseUrl?: string;
  /** cache TTL cap, default 10 minutes */
  ttlMs?: number;
  now?: () => number;
  timeoutMs?: number;
}

interface DoHAnswer {
  type: number;
  TTL: number;
  data: string;
}

interface DoHResponse {
  Status: number;
  Answer?: DoHAnswer[];
}

const DNS_TYPE_A = 1;

export function createDohResolver(opts: DoHOptions = {}): DoHResolver {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const baseUrl = opts.baseUrl ?? 'https://cloudflare-dns.com';
  const ttlMs = opts.ttlMs ?? 10 * 60 * 1000;
  const now = opts.now ?? Date.now;
  const cache = new Map<string, CachedEntry>();

  async function query(host: string): Promise<CachedEntry | null> {
    const url = `${baseUrl}/dns-query?name=${encodeURIComponent(host)}&type=A`;
    try {
      const res = await fetchImpl(url, {
        headers: { accept: 'application/dns-json' },
        signal: AbortSignal.timeout(opts.timeoutMs ?? 3000),
      });
      if (!res.ok) return null;
      const body = (await res.json()) as DoHResponse;
      if (body.Status !== 0 || !body.Answer) return null;
      const aRecords = body.Answer.filter((a) => a.type === DNS_TYPE_A);
      const ips = aRecords.map((a) => a.data);
      if (ips.length === 0) return null;
      // expire when the shortest-lived record could: min TTL, floored at 30s
      const minTtlSec = Math.max(30, Math.min(...aRecords.map((a) => a.TTL)));
      return { ips, expiresAt: now() + Math.min(minTtlSec * 1000, ttlMs) };
    } catch {
      return null;
    }
  }

  return {
    async resolve(host: string): Promise<string[] | null> {
      const cached = cache.get(host);
      if (cached && cached.expiresAt > now()) return cached.ips;
      const fresh = await query(host);
      if (!fresh) return null;
      cache.set(host, fresh);
      return fresh.ips;
    },
    cachedFor(host: string) {
      return cache.get(host);
    },
  };
}
