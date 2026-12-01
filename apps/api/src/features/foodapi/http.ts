// JSON-over-HTTP transports for the food APIs.
//
//   fetchJson — global fetch (OFF): standard DNS works for the OFF hosts.
//   nodeJson   — node:http(s) with a custom `lookup` (USDA): the OS resolver
//                is tried first; when it fails for the API host (the known
//                api.nal.usda.gov gap on this box), the DoH resolver supplies
//                the address while TLS SNI/Host stay the real hostname.
//
// Both: per-source timeout, a single 503/429 backoff retry, JSON-only
// responses (OFF's 503 page is HTML), and every attempt recorded in the
// shared request log.

import { lookup as dnsLookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';

import type { DoHResolver } from './doh';
import type { ExternalSource, RequestLog } from './requestLog';

export type JsonOutcome =
  | { ok: true; status: number; json: unknown }
  | { ok: false; status: number | null; reason: string; code: string | null };

/**
 * The upstream's own error code, when the error body is JSON: USDA answers a
 * 429 with `{"error":{"code":"OVER_RATE_LIMIT"}}`, OFF with `errors[0].code`.
 * Never thrown — an unrecognized body simply has no code.
 */
function upstreamErrorCode(text: string): string | null {
  if (!isJsonBody(text)) return null;
  try {
    const body = JSON.parse(text) as {
      error?: { code?: unknown };
      errors?: Array<{ code?: unknown }>;
    };
    const code = body.error?.code ?? body.errors?.[0]?.code ?? null;
    return typeof code === 'string' ? code : null;
  } catch {
    return null;
  }
}

/** 503 gets one backoff retry (OFF's maintenance pages, FDC blips). 429
 * does not — retrying a rate limit inside the same window only burns quota. */
const RETRY_STATUS = new Set([503]);
const RETRY_DELAY_MS = 350;

function isJsonBody(text: string): boolean {
  const trimmed = text.trimStart();
  return trimmed.startsWith('{') || trimmed.startsWith('[');
}

interface JsonRequestInit {
  method: string;
  headers: Record<string, string>;
  body?: string;
}

function buildInit(
  method: string,
  headers: Record<string, string> | undefined,
  body: unknown,
): JsonRequestInit {
  const merged: Record<string, string> = { accept: 'application/json', ...headers };
  const init: JsonRequestInit = { method, headers: merged };
  if (body !== undefined) {
    merged['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  return init;
}

async function fetchOnce(
  url: string,
  init: JsonRequestInit,
  timeoutMs: number,
  source: ExternalSource,
  log: RequestLog,
  fetchImpl: typeof fetch,
): Promise<JsonOutcome> {
  const startedAt = Date.now();
  const fetchInit: RequestInit = {
    method: init.method,
    headers: init.headers,
    signal: AbortSignal.timeout(timeoutMs),
  };
  if (init.body !== undefined) fetchInit.body = init.body;
  try {
    const res = await fetchImpl(url, fetchInit);
    const text = await res.text();
    const durationMs = Date.now() - startedAt;
    // any HTTP error status is a failure — error bodies are often valid JSON
    // (FDC's 429), which must not masquerade as an empty success
    const reason =
      res.status >= 400
        ? `HTTP ${res.status}`
        : isJsonBody(text)
          ? null
          : `non-JSON response (HTTP ${res.status})`;
    if (reason !== null) {
      log.record({
        source,
        method: init.method,
        url,
        status: res.status,
        ok: false,
        durationMs,
        error: reason,
      });
      return { ok: false, status: res.status, reason, code: upstreamErrorCode(text) };
    }
    try {
      const json: unknown = JSON.parse(text);
      log.record({
        source,
        method: init.method,
        url,
        status: res.status,
        ok: true,
        durationMs,
        error: null,
      });
      return { ok: true, status: res.status, json };
    } catch {
      log.record({
        source,
        method: init.method,
        url,
        status: res.status,
        ok: false,
        durationMs,
        error: 'invalid JSON',
      });
      return { ok: false, status: res.status, reason: 'invalid JSON', code: null };
    }
  } catch (err) {
    const reason = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    log.record({
      source,
      method: init.method,
      url,
      status: null,
      ok: false,
      durationMs: Date.now() - startedAt,
      error: reason,
    });
    return { ok: false, status: null, reason, code: null };
  }
}

/** Global-fetch JSON with timeout, backoff retries on 503, request logging. */
export async function fetchJson(
  url: string,
  opts: {
    source: ExternalSource;
    log: RequestLog;
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
    timeoutMs: number;
    fetchImpl?: typeof fetch;
    /** extra attempts after the first when the status is retryable */
    maxRetries?: number;
  },
): Promise<JsonOutcome> {
  const method = opts.method ?? 'GET';
  const init = buildInit(method, opts.headers, opts.body);
  const fetchImpl = opts.fetchImpl ?? fetch;
  const maxRetries = opts.maxRetries ?? 1;

  let outcome = await fetchOnce(url, init, opts.timeoutMs, opts.source, opts.log, fetchImpl);
  for (
    let attempt = 0;
    attempt < maxRetries && !outcome.ok && RETRY_STATUS.has(outcome.status ?? 0);
    attempt++
  ) {
    await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
    outcome = await fetchOnce(url, init, opts.timeoutMs, opts.source, opts.log, fetchImpl);
  }
  return outcome;
}

function lookupWithDohFallback(doh: DoHResolver): LookupFunction {
  return (hostname, _options, callback) => {
    dnsLookup(hostname, { family: 0 }, (err, address, family) => {
      if (!err && address) {
        callback(null, address, family);
        return;
      }
      void doh
        .resolve(hostname)
        .then((ips) => {
          const ip = ips?.[0];
          if (ip) callback(null, ip, 4);
          else callback(new Error(`unresolvable host: ${hostname}`), '', 4);
        })
        .catch((dohErr: unknown) => {
          callback(dohErr instanceof Error ? dohErr : new Error(String(dohErr)), '', 4);
        });
    });
  };
}

function nodeJsonOnce(
  url: string,
  init: JsonRequestInit,
  timeoutMs: number,
  source: ExternalSource,
  log: RequestLog,
  doh: DoHResolver,
): Promise<JsonOutcome> {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const parsed = new URL(url);
    const transport = parsed.protocol === 'http:' ? http : https;
    const req = transport.request(
      url,
      {
        method: init.method,
        headers: init.headers,
        family: 4,
        lookup: lookupWithDohFallback(doh),
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          const durationMs = Date.now() - startedAt;
          const status = res.statusCode ?? 0;
          // any HTTP error status is a failure — error bodies are often valid
          // JSON (FDC's 429), which must not masquerade as an empty success
          const reason =
            status >= 400
              ? `HTTP ${status}`
              : isJsonBody(text)
                ? null
                : `non-JSON response (HTTP ${status})`;
          if (reason !== null) {
            log.record({
              source,
              method: init.method,
              url,
              status,
              ok: false,
              durationMs,
              error: reason,
            });
            resolve({ ok: false, status, reason, code: upstreamErrorCode(text) });
            return;
          }
          try {
            const json: unknown = JSON.parse(text);
            log.record({
              source,
              method: init.method,
              url,
              status,
              ok: true,
              durationMs,
              error: null,
            });
            resolve({ ok: true, status, json });
          } catch {
            log.record({
              source,
              method: init.method,
              url,
              status,
              ok: false,
              durationMs,
              error: 'invalid JSON',
            });
            resolve({ ok: false, status, reason: 'invalid JSON', code: null });
          }
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error(`timeout after ${timeoutMs}ms`)));
    req.on('error', (err) => {
      const durationMs = Date.now() - startedAt;
      log.record({
        source,
        method: init.method,
        url,
        status: null,
        ok: false,
        durationMs,
        error: `${err.name}: ${err.message}`,
      });
      resolve({ ok: false, status: null, reason: `${err.name}: ${err.message}`, code: null });
    });
    if (init.body !== undefined) req.write(init.body);
    req.end();
  });
}

/**
 * node:http(s) JSON with the DoH-aware lookup, timeout, backoff retries on
 * 503, and request logging. `http://` bases work too (local mock servers in
 * tests, proxies in the field).
 */
export async function nodeJson(
  url: string,
  opts: {
    source: ExternalSource;
    log: RequestLog;
    doh: DoHResolver;
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
    timeoutMs: number;
    maxRetries?: number;
  },
): Promise<JsonOutcome> {
  const method = opts.method ?? 'GET';
  const init = buildInit(method, opts.headers, opts.body);
  const maxRetries = opts.maxRetries ?? 1;

  let outcome = await nodeJsonOnce(url, init, opts.timeoutMs, opts.source, opts.log, opts.doh);
  for (
    let attempt = 0;
    attempt < maxRetries && !outcome.ok && RETRY_STATUS.has(outcome.status ?? 0);
    attempt++
  ) {
    await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
    outcome = await nodeJsonOnce(url, init, opts.timeoutMs, opts.source, opts.log, opts.doh);
  }
  return outcome;
}
