// P9: the camera pane behind the scan button. It owns nothing but the stream:
// the decoded code is handed straight back to the search sheet, which puts it in
// the same place a typed barcode goes.

import { type ReactElement, useEffect, useRef, useState } from 'react';

import { startBarcodeScan } from '../lib/barcodeScan';

export function BarcodeScanSheet({
  onDetected,
  onCancel,
}: {
  onDetected: (code: string) => void;
  onCancel: () => void;
}): ReactElement {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let stop: (() => void) | null = null;
    const video = videoRef.current;
    if (video === null) return undefined;

    void startBarcodeScan({
      video,
      onDetect: (code) => {
        if (!cancelled) onDetected(code);
      },
      onError: (message) => {
        if (!cancelled) setError(message);
      },
    })
      .then((handle) => {
        // unmounting before the camera answered: the stream must not outlive
        // the sheet, so stop it the moment it arrives
        if (cancelled) handle.stop();
        else stop = handle.stop;
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'camera permission was refused — allow it in the browser, or type the barcode'
            : `the camera did not open — ${err instanceof Error ? err.message : String(err)}. Type the barcode instead.`,
        );
      });

    return () => {
      cancelled = true;
      stop?.();
    };
  }, [onDetected]);

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-card p-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold tracking-wide text-ink-soft uppercase">
          scanning — point the camera at the barcode
        </p>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-full border border-line px-3 py-1 text-xs text-ink-soft"
        >
          cancel
        </button>
      </div>
      <video
        ref={videoRef}
        autoPlay
        muted
        playsInline
        aria-label="barcode camera preview"
        className="aspect-video w-full rounded-lg bg-black/80 object-cover"
      />
      {error !== null && <p className="text-xs text-rose">{error}</p>}
    </div>
  );
}
