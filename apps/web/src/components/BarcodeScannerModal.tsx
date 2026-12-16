import { useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader } from '@zxing/browser';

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
    let stop: (() => void) | undefined;
    let cancelled = false;
    const reader = new BrowserMultiFormatReader();

    (async () => {
      try {
        const controls = await reader.decodeFromConstraints(
          { video: { facingMode: { ideal: 'environment' } }, audio: false },
          videoRef.current!,
          (result) => {
            if (!result) return;
            const code = result.getText().trim();
            const now = Date.now();
            if (code === last.current.code && now - last.current.at < 2000) return;
            last.current = { code, at: now };
            if (navigator.vibrate) navigator.vibrate(80);
            onDetected(code);
          }
        );
        if (cancelled) controls.stop(); else stop = () => controls.stop();
      } catch (e: any) {
        setError(
          e?.name === 'NotAllowedError'
            ? 'Camera permission denied. Allow camera access in your browser settings and try again.'
            : 'Could not start the camera. Use FC ID entry instead.'
        );
      }
    })();

    return () => { cancelled = true; stop?.(); };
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
