import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';

export interface LabelItem { fcId: string; productName: string; mrp?: number; age?: string | null; brand?: string | null }
export const LABEL_SIZES = ['50x30', '40x30', '50x25', '40x20', '58x40', '58x30'];
const KEY = 'fc_label_size';
export const getLabelSize = () => { try { return localStorage.getItem(KEY) || '50x30'; } catch { return '50x30'; } };
export const setLabelSize = (s: string) => { try { localStorage.setItem(KEY, s); } catch { /* ignore */ } };

export async function makeLabelPdf(it: LabelItem, size: string): Promise<Blob> {
  const [w, h] = size.split('x').map(Number);
  const pdf = new jsPDF({ orientation: w >= h ? 'landscape' : 'portrait', unit: 'mm', format: [w, h] });
  const pad = 1.5;
  const qr = Math.min(h - pad * 2, w * 0.38);
  const dataUrl = await QRCode.toDataURL(String(it.fcId), { margin: 0, width: 300, errorCorrectionLevel: 'M' });
  pdf.addImage(dataUrl, 'PNG', pad, (h - qr) / 2, qr, qr);
  const x = pad + qr + 1.8;
  const tw = w - x - pad;
  pdf.setTextColor(0, 0, 0);
  const small = h <= 25;
  let y = pad + 2.6;
  pdf.setFont('helvetica', 'bold'); pdf.setFontSize(small ? 5.5 : 6.5);
  const name = String(it.productName || '').replace(/\s+-\s+[^-]+$/, (m) => m); // keep colour suffix
  const lines = (pdf.splitTextToSize(name, tw) as string[]).slice(0, small ? 2 : 4);
  pdf.text(lines, x, y, { baseline: 'alphabetic' });
  y += lines.length * (small ? 2.1 : 2.7) + 0.8;
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(small ? 6 : 7);
  if (it.age) { pdf.text(`Size: ${it.age}`, x, y); y += small ? 2.6 : 3.2; }
  if (it.mrp != null && h >= 25) { pdf.setFont('helvetica', 'bold'); pdf.setFontSize(small ? 7 : 9); pdf.text(`MRP Rs.${Number(it.mrp).toLocaleString('en-IN')}`, x, y); y += small ? 2.8 : 3.6; }
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(small ? 5.5 : 6.5);
  pdf.text(`FC ${it.fcId}`, x, Math.min(y, h - pad));
  return pdf.output('blob');
}

// Opens the iPhone Share sheet with the PDF so staff can pick WePrint -> Print.
export async function shareLabel(it: LabelItem, size: string): Promise<'shared' | 'downloaded'> {
  const blob = await makeLabelPdf(it, size);
  const file = new File([blob], `label-${it.fcId}.pdf`, { type: 'application/pdf' });
  const nav: any = navigator;
  if (nav.canShare && nav.canShare({ files: [file] })) {
    try { await nav.share({ files: [file], title: `Label ${it.fcId}` }); return 'shared'; }
    catch (e: any) { if (e?.name === 'AbortError') return 'shared'; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return 'downloaded';
}
