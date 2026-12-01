// @vitest-environment jsdom
//
// P9: the scan affordance is capability-detected, and the decoder loop is the
// browser's own BarcodeDetector. jsdom has neither a camera nor the Shape
// Detection API, so both are injected here — the same code path the browser
// runs, minus the hardware.

import { afterEach, describe, expect, it, vi } from 'vitest';

import { BARCODE_DIGITS, barcodeScanSupport, SCAN_FORMATS, startBarcodeScan } from './barcodeScan';

interface FakeTrack {
  stop: ReturnType<typeof vi.fn>;
}

function fakeStream(): { stream: MediaStream; tracks: FakeTrack[] } {
  const tracks: FakeTrack[] = [{ stop: vi.fn() }];
  return {
    tracks,
    stream: {
      getTracks: () => tracks,
    } as unknown as MediaStream,
  };
}

function fakeVideo(): HTMLVideoElement {
  return {
    srcObject: null,
    muted: false,
    readyState: 4,
    play: async (): Promise<void> => undefined,
  } as unknown as HTMLVideoElement;
}

/** A BarcodeDetector stub: one queued answer per detect() call. */
function fakeDetector(frames: string[][]): {
  ctor: unknown;
  instances: Array<{ formats?: string[] }>;
} {
  const instances: Array<{ formats?: string[] }> = [];
  const queue = [...frames];
  class FakeDetector {
    static async getSupportedFormats(): Promise<string[]> {
      return [...SCAN_FORMATS];
    }
    constructor(readonly options?: { formats?: string[] }) {
      instances.push(options ?? {});
    }
    async detect(): Promise<Array<{ rawValue: string }>> {
      const next = queue.shift() ?? [];
      return next.map((rawValue) => ({ rawValue }));
    }
  }
  return { ctor: FakeDetector, instances };
}

function fakeWindow(detector: unknown, getUserMedia?: ReturnType<typeof vi.fn>): typeof globalThis {
  return {
    BarcodeDetector: detector,
    navigator: {
      mediaDevices: {
        getUserMedia: getUserMedia ?? vi.fn(async () => fakeStream().stream),
      },
    },
  } as unknown as typeof globalThis;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('barcodeScanSupport', () => {
  it('is false with an honest reason where the browser has no BarcodeDetector', () => {
    const support = barcodeScanSupport(fakeWindow(undefined));
    expect(support.supported).toBe(false);
    expect(support.reason).toMatch(/cannot scan barcodes/);
    expect(support.reason).toMatch(/type the code instead/);
  });

  it('is false when the API exists but no camera API is exposed', () => {
    const win = {
      BarcodeDetector: fakeDetector([]).ctor,
      navigator: {},
    } as unknown as typeof globalThis;
    const support = barcodeScanSupport(win);
    expect(support.supported).toBe(false);
    expect(support.reason).toMatch(/no camera API/);
  });

  it('is true on a detector-capable browser with a camera', () => {
    const support = barcodeScanSupport(fakeWindow(fakeDetector([]).ctor));
    expect(support.supported).toBe(true);
    expect(support.reason).toBeNull();
  });
});

describe('startBarcodeScan', () => {
  it('decodes a retail code, stops the camera, and reports it once', async () => {
    vi.useFakeTimers();
    const { ctor, instances } = fakeDetector([
      ['not a barcode'],
      ['5449000000996'],
      ['5449000000996'],
    ]);
    const getTracks = fakeStream();
    const getUserMedia = vi.fn(async () => getTracks.stream);
    const video = fakeVideo();
    const onDetect = vi.fn();
    const onError = vi.fn();

    const handle = await startBarcodeScan({
      video,
      win: fakeWindow(ctor, getUserMedia),
      onDetect,
      onError,
      intervalMs: 50,
    });

    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(video.srcObject).toBe(getTracks.stream);
    // the retail symbologies are what the detector is asked for
    expect(instances[0]?.formats).toEqual([...SCAN_FORMATS]);

    await vi.advanceTimersByTimeAsync(60); // "not a barcode" — ignored
    expect(onDetect).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60); // the real code
    expect(onDetect).toHaveBeenCalledExactlyOnceWith('5449000000996');
    // the camera is released the moment a code is read
    expect(getTracks.tracks[0]?.stop).toHaveBeenCalledOnce();
    expect(video.srcObject).toBeNull();

    await vi.advanceTimersByTimeAsync(200); // no second report after stop
    expect(onDetect).toHaveBeenCalledOnce();
    handle.stop(); // double stop is safe
    expect(onError).not.toHaveBeenCalled();
  });

  it('refuses cleanly where the browser cannot scan', async () => {
    await expect(
      startBarcodeScan({
        video: fakeVideo(),
        win: fakeWindow(undefined),
        onDetect: vi.fn(),
        onError: vi.fn(),
      }),
    ).rejects.toThrow(/not available in this browser/);
  });

  it('surfaces a decoder failure through onError instead of spinning', async () => {
    vi.useFakeTimers();
    class Broken {
      static async getSupportedFormats(): Promise<string[]> {
        return [...SCAN_FORMATS];
      }
      async detect(): Promise<never> {
        throw new Error('detector is not supported on this frame');
      }
    }
    const onError = vi.fn();
    const handle = await startBarcodeScan({
      video: fakeVideo(),
      win: fakeWindow(Broken),
      onDetect: vi.fn(),
      onError,
      intervalMs: 20,
    });
    await vi.advanceTimersByTimeAsync(30);
    expect(onError).toHaveBeenCalledOnce();
    expect(onError.mock.calls[0]?.[0]).toMatch(/failed/);
    handle.stop();
  });
});

describe('BARCODE_DIGITS', () => {
  it('is the same 8–14 digit rule the api applies', () => {
    expect(BARCODE_DIGITS.test('01234567')).toBe(true);
    expect(BARCODE_DIGITS.test('5449000000996')).toBe(true);
    expect(BARCODE_DIGITS.test('1234567')).toBe(false);
    expect(BARCODE_DIGITS.test('123456789012345')).toBe(false);
    expect(BARCODE_DIGITS.test('544900000099X')).toBe(false);
  });
});
