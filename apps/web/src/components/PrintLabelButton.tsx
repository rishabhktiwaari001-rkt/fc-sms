import { useState } from 'react';
import { LABEL_SIZES, LabelItem, getLabelSize, setLabelSize, shareLabel } from '../lib/labelPdf';

export default function PrintLabelButton({ item }: { item: LabelItem }) {
  const [size, setSize] = useState(getLabelSize());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  async function go() {
    setBusy(true); setNote('');
    try {
      const r = await shareLabel(item, size);
      setNote(r === 'shared' ? 'Choose WePrint → Print' : 'PDF downloaded — open it in WePrint');
    } catch { setNote('Could not make the label'); }
    setBusy(false);
  }
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
      <button className="btn btn-ghost" style={{ fontSize: 13, padding: '6px 12px' }} disabled={busy} onClick={go}>🖨 Print label</button>
      <select value={size} onChange={e => { setSize(e.target.value); setLabelSize(e.target.value); }} style={{ fontSize: 12, padding: '4px', borderRadius: 4, border: '1px solid var(--border)', background: 'var(--bg1)', color: 'var(--text1)' }} title="Label size in mm (width x height)">
        {LABEL_SIZES.map(s => <option key={s} value={s}>{s.replace('x', ' × ')} mm</option>)}
      </select>
      {note && <span style={{ fontSize: 11, color: 'var(--text2)' }}>{note}</span>}
    </span>
  );
}
