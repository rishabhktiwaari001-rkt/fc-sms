import { useEffect, useRef } from 'react';
import { mountSizeGap } from '../lib/sizeGapEngine';

export default function SizeGapCover() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    return mountSizeGap(ref.current);
  }, []);
  return <div ref={ref} className="sgsc" style={{ borderRadius: 10 }} />;
}
