// Métricas exactas de Helvetica / Helvetica-Bold y configuración de tablas compactas para PDF.

export type PdfFontKey = 'F1' | 'F2';
export type PdfRgb = readonly [number, number, number];
export type PdfAlign = 'left' | 'center' | 'right';

export interface PdfColumnSpec {
  key: string;
  label: string;
  width: number;
  align: PdfAlign;
}

export interface PdfTableSpec {
  marginX: number;
  tableWidth: number;
  padX: number;
  padY: number;
  headerHeight: number;
  headerFontSize: number;
  bodyFontSize: number;
  lineHeight: number;
  columns: readonly PdfColumnSpec[];
}

export const PDF_COLORS = {
  headerBg: [0.941, 0.925, 0.894] as PdfRgb,
  headerText: [0.22, 0.2, 0.19] as PdfRgb,
  rowEven: [1, 1, 1] as PdfRgb,
  rowOdd: [0.965, 0.957, 0.941] as PdfRgb,
  outerBorder: [0.788, 0.761, 0.714] as PdfRgb,
  rowBorder: [0.855, 0.831, 0.792] as PdfRgb,
  colBorder: [0.89, 0.871, 0.839] as PdfRgb,
  textMain: [0.15, 0.135, 0.13] as PdfRgb,
  textMuted: [0.38, 0.36, 0.34] as PdfRgb,
  textFooter: [0.48, 0.45, 0.42] as PdfRgb,
  summaryBg: [0.949, 0.933, 0.902] as PdfRgb,
} as const;

// Anchos aproximados por carácter basados en las tablas oficiales AFM de Helvetica / Helvetica-Bold (en milésimas de em)
function glyphWidthUnits(ch: string, bold: boolean): number {
  const base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const c = base.length > 0 ? base[0] : ch;

  if (c === ' ') return 278;
  if (c >= '0' && c <= '9') return 556;
  if (c === '.' || c === ',' || c === ':' || c === ';' || c === '!' || c === 'i' || c === 'l' || c === '|') {
    return bold ? 333 : 278;
  }
  if (c === 'I' || c === 'j' || c === 'f' || c === 't' || c === '(' || c === ')' || c === '[' || c === ']' || c === '/') {
    return bold ? 333 : 295;
  }
  if (c === '-' || c === '–') return 333;
  if (c === '—') return 1000;
  if (c === '·' || c === '•') return 350;
  if (c === '*' || c === '"' || c === "'") return 389;
  if (c === 'm' || c === 'M') return bold ? 889 : 833;
  if (c === 'w' || c === 'W') return bold ? 944 : 889;
  if (c === 'r' || c === 's' || c === 'c' || c === 'z' || c === 'x' || c === 'k' || c === 'v' || c === 'y') {
    return bold ? 556 : 500;
  }
  if (c >= 'a' && c <= 'z') return bold ? 580 : 540;
  if (c === 'Q' || c === 'O' || c === 'G' || c === 'C' || c === 'D' || c === 'H' || c === 'N' || c === 'U' || c === 'R') {
    return bold ? 740 : 710;
  }
  if (c >= 'A' && c <= 'Z') return bold ? 690 : 655;
  if (c === '$' || c === '%' || c === '&') return c === '%' ? 889 : 610;
  return bold ? 580 : 545;
}

export function measurePdfText(text: string, fontSize: number, font: PdfFontKey): number {
  const bold = font === 'F2';
  let units = 0;
  for (const ch of text) {
    units += glyphWidthUnits(ch, bold);
  }
  return (units / 1000) * fontSize;
}

export function wrapTextByWidth(
  text: string,
  maxWidth: number,
  fontSize: number,
  font: PdfFontKey = 'F1'
): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [''];
  if (measurePdfText(clean, fontSize, font) <= maxWidth) return [clean];

  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (measurePdfText(candidate, fontSize, font) <= maxWidth) {
      current = candidate;
      continue;
    }

    if (current) {
      lines.push(current);
      current = '';
    }

    if (measurePdfText(word, fontSize, font) <= maxWidth) {
      current = word;
    } else {
      let chunk = '';
      for (const ch of word) {
        const next = chunk + ch;
        if (chunk && measurePdfText(next, fontSize, font) > maxWidth) {
          lines.push(chunk);
          chunk = ch;
        } else {
          chunk = next;
        }
      }
      current = chunk;
    }
  }

  if (current) lines.push(current);
  return lines;
}

// Bodega FC (Letter 612pt, margen 48pt => ancho total 516pt)
export const FC_TABLE_SPEC: PdfTableSpec = {
  marginX: 48,
  tableWidth: 516,
  padX: 5,
  padY: 4,
  headerHeight: 19,
  headerFontSize: 7.7,
  bodyFontSize: 8.4,
  lineHeight: 10.4,
  columns: [
    {key: 'product', label: 'PRODUCTO', width: 256, align: 'left'},
    {key: 'qty', label: 'CANT.', width: 42, align: 'center'},
    {key: 'tag', label: 'ETIQ.', width: 42, align: 'center'},
    {key: 'priceBs', label: 'PRECIO BS', width: 84, align: 'right'},
    {key: 'amountBs', label: 'IMPORTE BS', width: 92, align: 'right'},
  ],
};

// W&E (Letter 612pt, margen 38pt => ancho total 536pt)
export const WYE_TABLE_SPEC: PdfTableSpec = {
  marginX: 38,
  tableWidth: 536,
  padX: 4.5,
  padY: 4,
  headerHeight: 19,
  headerFontSize: 7.2,
  bodyFontSize: 7.8,
  lineHeight: 9.8,
  columns: [
    {key: 'product', label: 'PRODUCTO', width: 204, align: 'left'},
    {key: 'variant', label: 'VARIANTE', width: 76, align: 'left'},
    {key: 'qty', label: 'CANT.', width: 34, align: 'center'},
    {key: 'tag', label: 'ETIQ.', width: 34, align: 'center'},
    {key: 'usd', label: 'USD REF', width: 52, align: 'right'},
    {key: 'priceBs', label: 'PRECIO BS', width: 66, align: 'right'},
    {key: 'amountBs', label: 'IMPORTE BS', width: 70, align: 'right'},
  ],
};

// Constancia de consulta (Letter 612pt, margen 64pt => ancho total 484pt)
export const CONSULT_TABLE_SPEC: PdfTableSpec = {
  marginX: 64,
  tableWidth: 484,
  padX: 6,
  padY: 4,
  headerHeight: 19,
  headerFontSize: 8.0,
  bodyFontSize: 8.9,
  lineHeight: 10.8,
  columns: [
    {key: 'product', label: 'PRODUCTO CONSULTADO', width: 398, align: 'left'},
    {key: 'qty', label: 'CANT. REF.', width: 86, align: 'center'},
  ],
};
