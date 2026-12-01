// In-process record of every external USDA/OFF/FatSecret/DoH attempt (NFR-3:
// external calls happen only at search time, logged). Ring buffer, tRPC-exposed
// so "the second search made zero network calls" is verifiable, not assumed.

export type ExternalSource = 'usda' | 'off' | 'fatsecret' | 'doh';

export interface ExternalCall {
  ts: number;
  source: ExternalSource;
  method: string;
  url: string;
  status: number | null;
  ok: boolean;
  durationMs: number;
  error: string | null;
}

export class RequestLog {
  private entries: ExternalCall[] = [];

  constructor(private readonly capacity = 100) {}

  record(entry: Omit<ExternalCall, 'ts'>): void {
    this.entries.unshift({ ts: Date.now(), ...entry });
    if (this.entries.length > this.capacity) this.entries.length = this.capacity;
    if (entry.ok) {
      console.debug(
        `[foodapi] ${entry.source} ${entry.method} ${entry.url} -> ${entry.status} (${entry.durationMs}ms)`,
      );
    } else {
      console.warn(
        `[foodapi] ${entry.source} ${entry.method} ${entry.url} failed: ${entry.error ?? `status ${entry.status}`} (${entry.durationMs}ms)`,
      );
    }
  }

  /** newest-first copy */
  recent(): ExternalCall[] {
    return [...this.entries];
  }

  count(source?: ExternalSource): number {
    return source ? this.entries.filter((e) => e.source === source).length : this.entries.length;
  }
}
