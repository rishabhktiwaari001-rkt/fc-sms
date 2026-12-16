import { useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';

interface Props {
  onDetected: (code: string) => void;
  onClose: () => void;
  status?: { text: string; ok: boolean } | null;
}

/** Full-screen camera scanner. Calls onDetected once per distinct code (2s debounce). */
export default function BarcodeScannerModal({ onDetected, onClose, status }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const last = useRef<{ code: string; at: number }>({ code: '', at: 0 });

  useEffect(() => {
    let stopFn: (() => void) | undefined;
    let cancelled = false;

    const emit = (code: string) => {
      const now = Date.now();
      if (!code || (code === last.current.code && now - last.current.at < 2000)) return;
      last.current = { code, at: now };
      if (navigator.vibrate) navigator.vibrate(80);
      onDetected(code);
    };

    const constraints: MediaStreamConstraints = {
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 },
        // @ts-ignore — continuous autofocus where supported
        advanced: [{ focusMode: 'continuous' }],
      },
    };

    (async () => {
      try {
        const BD = (window as any).BarcodeDetector;
        if (BD) {
          // Fast path: native hardware-accelerated detector (Chrome / Android)
          const detector = new BD({ formats: ['code_128', 'ean_13', 'ean_8', 'code_39', 'upc_a', 'upc_e', 'itf', 'qr_code'] });
          const stream = await navigator.mediaDevices.getUserMedia(constraints);
          if (cancelled) { stream.getTracks().forEach(t => t.stop()); return; }
          const video = videoRef.current!;
          video.srcObject = stream;
          await video.play();
          let busy = false;
          const timer = window.setInterval(async () => {
            if (busy || video.readyState < 2) return;
            busy = true;
            try {
              const found = await detector.detect(video);
              if (found.length) emit(String(found[0].rawValue).trim());
            } catch { /* ignore frame errors */ }
            busy = false;
          }, 80);
          stopFn = () => { window.clearInterval(timer); stream.getTracks().forEach(t => t.stop()); };
          return;
        }

        // Fallback (iPhone Safari etc.): zxing, limited formats, fast polling
        const hints = new Map();
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [
          BarcodeFormat.CODE_128, BarcodeFormat.EAN_13, BarcodeFormat.EAN_8,
          BarcodeFormat.CODE_39, BarcodeFormat.UPC_A, BarcodeFormat.ITF, BarcodeFormat.QR_CODE,
        ]);
        const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 60 });
        const controls = await reader.decodeFromConstraints(constraints, videoRef.current!, (result) => {
          if (result) emit(result.getText().trim());
        });
        if (cancelled) controls.stop(); else stopFn = () => controls.stop();
      } catch (e: any) {
        setError(
          e?.name === 'NotAllowedError'
            ? 'Camera permission denied. Allow camera access in your browser settings and try again.'
            : 'Could not start the camera. Use FC ID entry instead.'
        );
      }
    })();

    return () => { cancelled = true; stopFn?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.92)', zIndex: 1000, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div style={{ color: '#fff', fontWeight: 700, marginBottom: 10 }}>Point the camera at the product barcode</div>
      <div style={{ position: 'relative', width: '100%', maxWidth: 480 }}>
        <video ref={videoRef} muted playsInline style={{ width: '100%', borderRadius: 10, background: '#000' }} />
        <div style={{ position: 'absolute', left: '10%', right: '10%', top: '50%', height: 2, background: 'rgba(239,68,68,0.85)' }} />
      </div>
      {status && <div style={{ marginTop: 12, maxWidth: 480, textAlign: 'center', fontWeight: 700, color: status.ok ? '#86efac' : '#fca5a5' }}>{status.text}</div>}
      {error && <div style={{ color: '#fca5a5', marginTop: 12, maxWidth: 480, textAlign: 'center' }}>{error}</div>}
      <button className="btn btn-brand" style={{ marginTop: 16 }} onClick={onClose}>Close scanner</button>
    </div>
  );
}
