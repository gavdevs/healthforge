// Test-only helper: a local HTTP mock server so client behavior (timeouts,
// 503 retries, endpoint fallback chains, JSON-vs-HTML handling) is exercised
// over real sockets without touching the live APIs.

import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface MockRequest {
  method: string;
  url: string;
  body: string | null;
}

export interface MockResponse {
  status: number;
  body: string;
  headers?: Record<string, string>;
  /** default true — set false to simulate a socket that never answers */
  respond?: boolean;
}

export type MockHandler = (req: MockRequest) => MockResponse | Promise<MockResponse>;

export interface MockServer {
  url: string;
  requests: MockRequest[];
  close(): Promise<void>;
}

export function startMockServer(handler: MockHandler): Promise<MockServer> {
  const requests: MockRequest[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const captured: MockRequest = {
        method: req.method ?? 'GET',
        url: req.url ?? '/',
        body: chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : null,
      };
      requests.push(captured);
      void Promise.resolve(handler(captured)).then((mock) => {
        if (mock.respond === false) return; // never answer: client must time out
        res.writeHead(mock.status, {
          'content-type': mock.headers?.['content-type'] ?? 'application/json',
          ...mock.headers,
        });
        res.end(mock.body);
      });
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        requests,
        close: () => new Promise<void>((res, rej) => server.close((e) => (e ? rej(e) : res()))),
      });
    });
  });
}

export function jsonResponse(status: number, payload: unknown): MockResponse {
  return { status, body: JSON.stringify(payload) };
}

export const HTML_503: MockResponse = {
  status: 503,
  body: '<!DOCTYPE html><html><head><title>Page temporarily unavailable</title></head></html>',
  headers: { 'content-type': 'text/html' },
};
