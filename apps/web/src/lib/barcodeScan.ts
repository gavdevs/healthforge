// P9: the browser's own barcode decoder, behind one capability check.
//
// `BarcodeDetector` is Chromium's (Android Chrome, ChromeOS, and desktop Chrome
// builds that ship the Shape Detection API). Safari and Firefox do not have it,
// so the scan affordance is *capability-detected* — never user-agent sniffed —
// and the typed barcode stays the fallback there. A browser without the API
// gets no button at all rather than a dead one.
//
// Everything is injectable (`win`) so jsdom can drive the same code the browser
// runs: no camera, no `BarcodeDetector`, no file.

export interface DetectedBarcode {
  rawValue: string;
}

export interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<DetectedBarcode[]>;
}

type BarcodeDetectorCtor = (new (options?: {
  formats?: string[];
}) => BarcodeDetectorLike) & {
  getSupportedFormats?: () => Promise<string[]>;
};

interface ScanWindow {
  BarcodeDetector?: BarcodeDetectorCtor;
  navigator?: {
    mediaDevices?: {
      getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
    };
  };
}

/** The retail symbologies: EAN-13 and UPC-A are what boxes and cans carry. */
export const SCAN_FORMATS = ['ean_13', 'upc_a', 'ean_8', 'itf', 'upc_e', 'code_128'] as const;

/** GTIN digits, 8–14 — the same rule the api's BarcodeSchema applies. */
export const BARCODE_DIGITS = /^\d{8,14}$/;

export interface BarcodeScanSupport {
  supported: boolean;
  /** the honest "why not", for a note beside the field — never a spinner */
  reason: string | null;
}

export function barcodeScanSupport(win: Window | typeof globalThis = window): BarcodeScanSupport {
  const candidate = (win as unknown as ScanWindow).BarcodeDetector;
  if (typeof candidate !== 'function') {
    return {
      supported: false,
      reason:
        'this browser cannot scan barcodes (no BarcodeDetector — Linux/Windows desktop Chrome, Safari and Firefox do not ship one) — type the code instead',
    };
  }
  const media = (win as unknown as ScanWindow).navigator?.mediaDevices;
  if (typeof media?.getUserMedia !== 'function') {
    return {
      supported: false,
      reason: 'this browser exposes no camera API — type the barcode instead',
    };
  }
  return { supported: true, reason: null };
}

export interface BarcodeScanHandle {
  /** stop the camera and the decode loop — safe to call twice */
  stop(): void;
}

export interface StartBarcodeScanOptions {
  video: HTMLVideoElement;
  win?: Window | typeof globalThis;
  formats?: readonly string[];
  intervalMs?: number;
  onDetect(value: string): void;
  onError(message: string): void;
}

/**
 * Open the camera, decode frames until one carries a retail barcode, then stop.
 * Resolves to a handle as soon as the stream is attached; the caller stops it on
 * unmount / cancel. Errors arrive through `onError` as sentences the sheet can
 * show (permission denied, no camera), never as a silent dead button.
 */
export async function startBarcodeScan(opts: StartBarcodeScanOptions): Promise<BarcodeScanHandle> {
  const win = (opts.win ?? window) as unknown as ScanWindow;
  const Ctor = win.BarcodeDetector;
  const media = win.navigator?.mediaDevices;
  const getUserMedia = media?.getUserMedia;
  if (typeof Ctor !== 'function' || typeof getUserMedia !== 'function' || media === undefined) {
    throw new Error('barcode scanning is not available in this browser');
  }

  const wanted = [...(opts.formats ?? SCAN_FORMATS)];
  let formats = wanted;
  if (typeof Ctor.getSupportedFormats === 'function') {
    try {
      const supported = await Ctor.getSupportedFormats();
      const usable = wanted.filter((f) => supported.includes(f));
      if (usable.length > 0) formats = usable;
    } catch {
      // the list is a hint; a detector that answers with all formats still works
    }
  }
  let detector: BarcodeDetectorLike;
  try {
    detector = new Ctor({ formats });
  } catch {
    detector = new Ctor();
  }

  const stream = await getUserMedia.call(media, {
    video: { facingMode: 'environment' },
    audio: false,
  });

  const video = opts.video;
  video.srcObject = stream;
  video.muted = true;
  try {
    await video.play();
  } catch {
    // autoplay policies: the frame loop simply starts once frames arrive
  }

  let stopped = false;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
  };

  const tick = async (): Promise<void> => {
    if (stopped || video.readyState < 2) return;
    try {
      const codes = await detector.detect(video);
      const hit = codes
        .map((code) => (code.rawValue ?? '').replace(/\D/g, ''))
        .find((value) => BARCODE_DIGITS.test(value));
      if (hit !== undefined) {
        stop();
        opts.onDetect(hit);
      }
    } catch (err) {
      // one unreadable frame is not a failure — but a detector that keeps
      // throwing is, and the sheet says so instead of spinning forever
      if (err instanceof Error && /not supported|detector/i.test(err.message)) {
        stop();
        opts.onError(`the barcode decoder failed: ${err.message}`);
      }
    }
  };

  const timer = setInterval(() => {
    void tick();
  }, opts.intervalMs ?? 250);

  return { stop };
}
