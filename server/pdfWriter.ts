// Escritor de PDF 1.4 propio en TypeScript puro (Secciones 22 y 29.7)
// Fuentes estándar Helvetica / Helvetica-Bold con WinAnsiEncoding (soporta Ñ, tildes y ASCII).
// Sin dependencias externas. Genera exclusivamente desde snapshots finalizados.

import {formatBs, formatUsd} from '../shared/money.ts';
import {formatCaracasDateTime} from '../shared/normalize.ts';
import {VARIANT_LABELS, type FinalDocumentDTO} from '../shared/types.ts';
import {
  CONSULT_TABLE_SPEC,
  FC_TABLE_SPEC,
  PDF_COLORS,
  WYE_TABLE_SPEC,
  measurePdfText,
  wrapTextByWidth,
  type PdfFontKey,
  type PdfRgb,
  type PdfTableSpec,
} from './pdfLayout.ts';

// Mapeo de caracteres Unicode -> bytes WinAnsiEncoding (Windows-1252)
const WIN_ANSI_EXTRA: Record<string, number> = {
  '€': 0x80,
  '‚': 0x82,
  '„': 0x84,
  '…': 0x85,
  '•': 0x95,
  '–': 0x96,
  '—': 0x97,
  '‘': 0x91,
  '’': 0x92,
  '“': 0x93,
  '”': 0x94,
};

function sanitizeForWinAnsi(input: string): string {
  return input
    .normalize('NFC')
    .replace(/[\u00B4]/g, "'")
    .replace(/\u202F|\u00A0/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF€‚„…•–—‘’“”]/g, '');
}

function escapePdfLiteral(text: string): Buffer {
  const safe = sanitizeForWinAnsi(text);
  const bytes: number[] = [];
  for (const ch of safe) {
    const code = ch.codePointAt(0) ?? 32;
    let b: number;
    if (ch in WIN_ANSI_EXTRA) {
      b = WIN_ANSI_EXTRA[ch];
    } else if (code >= 0x20 && code <= 0xff) {
      b = code;
    } else {
      b = 0x3f; // '?'
    }
    if (b === 0x28 || b === 0x29 || b === 0x5c) {
      bytes.push(0x5c, b);
    } else {
      bytes.push(b);
    }
  }
  return Buffer.from(bytes);
}

class PdfPageCanvas {
  private ops: Buffer[] = [];
  readonly width = 612; // Letter
  readonly height = 792;

  private pushStr(s: string): void {
    this.ops.push(Buffer.from(s + '\n', 'latin1'));
  }

  rectFill(x: number, y: number, w: number, h: number, rgb: PdfRgb): void {
    this.pushStr(
      `${rgb[0].toFixed(3)} ${rgb[1].toFixed(3)} ${rgb[2].toFixed(3)} rg ${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re f`
    );
  }

  rectStroke(x: number, y: number, w: number, h: number, rgb: PdfRgb, width = 0.65): void {
    this.pushStr(
      `${rgb[0].toFixed(3)} ${rgb[1].toFixed(3)} ${rgb[2].toFixed(3)} RG ${width.toFixed(2)} w ${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re S`
    );
  }

  line(x1: number, y1: number, x2: number, y2: number, rgb: PdfRgb, width = 0.55): void {
    this.pushStr(
      `${rgb[0].toFixed(3)} ${rgb[1].toFixed(3)} ${rgb[2].toFixed(3)} RG ${width.toFixed(2)} w ${x1.toFixed(1)} ${y1.toFixed(1)} m ${x2.toFixed(1)} ${y2.toFixed(1)} l S`
    );
  }

  text(
    str: string,
    x: number,
    y: number,
    size = 9,
    font: PdfFontKey = 'F1',
    rgb: PdfRgb = PDF_COLORS.textMain
  ): void {
    const escaped = escapePdfLiteral(str);
    this.ops.push(
      Buffer.from(
        `${rgb[0].toFixed(3)} ${rgb[1].toFixed(3)} ${rgb[2].toFixed(3)} rg BT /${font} ${size.toFixed(1)} Tf ${x.toFixed(1)} ${y.toFixed(1)} Td (`,
        'latin1'
      )
    );
    this.ops.push(escaped);
    this.ops.push(Buffer.from(') Tj ET\n', 'latin1'));
  }

  textRight(
    str: string,
    rightX: number,
    y: number,
    size = 9,
    font: PdfFontKey = 'F1',
    rgb: PdfRgb = PDF_COLORS.textMain
  ): void {
    const width = measurePdfText(str, size, font);
    const startX = Math.max(16, rightX - width);
    this.text(str, startX, y, size, font, rgb);
  }

  textCenter(
    str: string,
    centerX: number,
    y: number,
    size = 9,
    font: PdfFontKey = 'F1',
    rgb: PdfRgb = PDF_COLORS.textMain
  ): void {
    const width = measurePdfText(str, size, font);
    this.text(str, centerX - width / 2, y, size, font, rgb);
  }

  toBuffer(): Buffer {
    return Buffer.concat(this.ops);
  }
}

interface TableCellValue {
  text: string;
  font?: PdfFontKey;
  rgb?: PdfRgb;
}

function drawTableHeader(canvas: PdfPageCanvas, spec: PdfTableSpec, topY: number): number {
  const {marginX, tableWidth, padX, headerHeight, headerFontSize, columns} = spec;
  const bottomY = topY - headerHeight;
  canvas.rectFill(marginX, bottomY, tableWidth, headerHeight, PDF_COLORS.headerBg);
  canvas.rectStroke(marginX, bottomY, tableWidth, headerHeight, PDF_COLORS.outerBorder, 0.7);

  const baselineY = bottomY + (headerHeight - headerFontSize * 0.72) / 2;
  let cursorX = marginX;
  for (let i = 0; i < columns.length; i++) {
    const col = columns[i];
    if (i > 0) {
      canvas.line(cursorX, bottomY, cursorX, topY, PDF_COLORS.colBorder, 0.45);
    }
    if (col.align === 'left') {
      canvas.text(col.label, cursorX + padX, baselineY, headerFontSize, 'F2', PDF_COLORS.headerText);
    } else if (col.align === 'center') {
      canvas.textCenter(col.label, cursorX + col.width / 2, baselineY, headerFontSize, 'F2', PDF_COLORS.headerText);
    } else {
      canvas.textRight(col.label, cursorX + col.width - padX, baselineY, headerFontSize, 'F2', PDF_COLORS.headerText);
    }
    cursorX += col.width;
  }

  canvas.line(marginX, bottomY, marginX + tableWidth, bottomY, PDF_COLORS.outerBorder, 0.8);
  return bottomY;
}

function measureTableRowHeight(spec: PdfTableSpec, wrappedFirstCol: string[]): number {
  return (
    spec.padY * 2 +
    (wrappedFirstCol.length - 1) * spec.lineHeight +
    spec.bodyFontSize * 0.88
  );
}

function drawTableRow(
  canvas: PdfPageCanvas,
  spec: PdfTableSpec,
  topY: number,
  rowIndex: number,
  wrappedFirstCol: string[],
  otherCells: TableCellValue[]
): number {
  const {marginX, tableWidth, padX, padY, bodyFontSize, lineHeight, columns} = spec;
  const rowHeight = measureTableRowHeight(spec, wrappedFirstCol);
  const bottomY = topY - rowHeight;
  const bg = rowIndex % 2 === 1 ? PDF_COLORS.rowOdd : PDF_COLORS.rowEven;

  canvas.rectFill(marginX, bottomY, tableWidth, rowHeight, bg);

  const firstBaselineY = topY - padY - bodyFontSize * 0.78;
  let cursorX = marginX;

  for (let i = 0; i < columns.length; i++) {
    const col = columns[i];
    if (i > 0) {
      canvas.line(cursorX, bottomY, cursorX, topY, PDF_COLORS.colBorder, 0.4);
    }
    if (i === 0) {
      for (let li = 0; li < wrappedFirstCol.length; li++) {
        canvas.text(
          wrappedFirstCol[li],
          cursorX + padX,
          firstBaselineY - li * lineHeight,
          bodyFontSize,
          'F1',
          PDF_COLORS.textMain
        );
      }
    } else {
      const cell = otherCells[i - 1];
      if (cell && cell.text) {
        const font = cell.font ?? 'F1';
        const rgb = cell.rgb ?? PDF_COLORS.textMain;
        if (col.align === 'left') {
          canvas.text(cell.text, cursorX + padX, firstBaselineY, bodyFontSize, font, rgb);
        } else if (col.align === 'center') {
          canvas.textCenter(cell.text, cursorX + col.width / 2, firstBaselineY, bodyFontSize, font, rgb);
        } else {
          canvas.textRight(cell.text, cursorX + col.width - padX, firstBaselineY, bodyFontSize, font, rgb);
        }
      }
    }
    cursorX += col.width;
  }

  // Bordes exteriores verticales y línea inferior sutil de fila
  canvas.line(marginX, bottomY, marginX, topY, PDF_COLORS.outerBorder, 0.65);
  canvas.line(marginX + tableWidth, bottomY, marginX + tableWidth, topY, PDF_COLORS.outerBorder, 0.65);
  canvas.line(marginX, bottomY, marginX + tableWidth, bottomY, PDF_COLORS.rowBorder, 0.55);

  return bottomY;
}

function compilePdfDocument(pages: PdfPageCanvas[]): Buffer {
  const objects: Buffer[] = [];
  // Obj 1: Catalog
  // Obj 2: Pages
  // Obj 3: Font F1 (Helvetica WinAnsi)
  // Obj 4: Font F2 (Helvetica-Bold WinAnsi)
  objects.push(Buffer.from('<< /Type /Catalog /Pages 2 0 R >>', 'latin1'));
  const kidsRefs = pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ');
  objects.push(Buffer.from(`<< /Type /Pages /Kids [ ${kidsRefs} ] /Count ${pages.length} >>`, 'latin1'));
  objects.push(Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', 'latin1'));
  objects.push(Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>', 'latin1'));

  for (let i = 0; i < pages.length; i++) {
    const pageObjId = 5 + i * 2;
    const contentObjId = pageObjId + 1;
    const content = pages[i].toBuffer();
    objects.push(
      Buffer.from(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>`,
        'latin1'
      )
    );
    objects.push(
      Buffer.concat([
        Buffer.from(`<< /Length ${content.length} >>\nstream\n`, 'latin1'),
        content,
        Buffer.from('endstream', 'latin1'),
      ])
    );
  }

  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'binary')];
  const offsets: number[] = [0];
  let cursor = parts[0].length;

  for (let i = 0; i < objects.length; i++) {
    offsets.push(cursor);
    const header = Buffer.from(`${i + 1} 0 obj\n`, 'latin1');
    const footer = Buffer.from('\nendobj\n', 'latin1');
    const objBuf = Buffer.concat([header, objects[i], footer]);
    parts.push(objBuf);
    cursor += objBuf.length;
  }

  const xrefOffset = cursor;
  let xref = `xref\n0 ${objects.length + 1}\n`;
  xref += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  parts.push(Buffer.from(xref + trailer, 'latin1'));
  return Buffer.concat(parts);
}

export function generateDocumentPdf(doc: FinalDocumentDTO): Buffer {
  const pages: Array<{canvas: PdfPageCanvas; marginX: number; tableWidth: number}> = [];
  const isFc = doc.distributorId === 'fc';
  const accent: PdfRgb = isFc ? [0.176, 0.416, 0.31] : [0.067, 0.067, 0.067];
  const white: PdfRgb = [1, 1, 1];
  const bannerSub: PdfRgb = [0.92, 0.95, 0.93];

  const drawHeader = (
    canvas: PdfPageCanvas,
    sectionTitle: string,
    continuation: boolean,
    spec: PdfTableSpec
  ): number => {
    const {marginX, tableWidth} = spec;
    const rightX = marginX + tableWidth;

    canvas.rectFill(marginX, 728, tableWidth, 34, accent);
    canvas.text(sectionTitle, marginX + 12, 745, 11.5, 'F2', white);
    canvas.textRight(doc.code, rightX - 12, 745, 9.5, 'F2', white);
    canvas.text(doc.distributorName, marginX + 12, 733, 8.2, 'F1', bannerSub);
    canvas.textRight(
      continuation ? 'Continuación' : 'Documento interno (no fiscal)',
      rightX - 12,
      733,
      8,
      'F1',
      bannerSub
    );

    let y = 710;
    canvas.text(`Lista: ${doc.listName}`, marginX, y, 9.6, 'F2', PDF_COLORS.textMain);
    y -= 13;
    const metaParts = [`Finalizado: ${formatCaracasDateTime(doc.finalizedAt)}`];
    if (sectionTitle.includes('FACTURA')) {
      if (doc.rateCents !== null) {
        metaParts.push(`Tasa BCV: ${formatBs(doc.rateCents)}`);
      }
      // §11 FC incluye fecha documental; W&E nunca muestra fecha ni marcador
      if (isFc && doc.documentDateDisplay) {
        metaParts.push(`Fecha FC: ${doc.documentDateDisplay}`);
      }
    }
    canvas.text(metaParts.join('  ·  '), marginX, y, 8.3, 'F1', PDF_COLORS.textMuted);
    y -= 9;
    canvas.line(marginX, y, rightX, y, PDF_COLORS.outerBorder, 0.7);
    return y - 10;
  };

  // === SECCIÓN 1: FACTURA DE COMPRA ===
  if (doc.hasInvoice) {
    const spec = isFc ? FC_TABLE_SPEC : WYE_TABLE_SPEC;
    const productMaxTextWidth = spec.columns[0].width - spec.padX * 2;
    let canvas = new PdfPageCanvas();
    pages.push({canvas, marginX: spec.marginX, tableWidth: spec.tableWidth});
    let y = drawHeader(canvas, 'FACTURA INTERNA DE COMPRA', false, spec);
    y = drawTableHeader(canvas, spec, y);

    for (let idx = 0; idx < doc.invoiceLines.length; idx++) {
      const line = doc.invoiceLines[idx];
      const nameLines = wrapTextByWidth(line.name, productMaxTextWidth, spec.bodyFontSize, 'F1');
      const rowHeight = measureTableRowHeight(spec, nameLines);

      if (y - rowHeight < 76) {
        canvas.line(
          spec.marginX,
          y,
          spec.marginX + spec.tableWidth,
          y,
          PDF_COLORS.outerBorder,
          0.7
        );
        canvas = new PdfPageCanvas();
        pages.push({canvas, marginX: spec.marginX, tableWidth: spec.tableWidth});
        y = drawHeader(canvas, 'FACTURA INTERNA DE COMPRA', true, spec);
        y = drawTableHeader(canvas, spec, y);
      }

      const tag = line.currencyTag ?? 'VES';
      const isUsd = tag === 'USD';
      const unitBs = formatBs(line.unitPriceBsCents ?? 0).replace(' Bs', '');
      const amountRaw = formatBs(line.lineAmountBsCents ?? 0).replace(' Bs', '');
      const amountText = isUsd ? `${amountRaw}*` : amountRaw;

      const cells: TableCellValue[] = isFc
        ? [
            {text: String(line.quantity)},
            {text: tag, font: isUsd ? 'F2' : 'F1'},
            {text: unitBs},
            {text: amountText, font: isUsd ? 'F1' : 'F2'},
          ]
        : [
            {
              text: `${line.variant ? VARIANT_LABELS[line.variant] : 'Precio 2'}${
                line.docQuantity ? ` (${line.docQuantity})` : ''
              }`,
            },
            {text: String(line.quantity)},
            {text: tag, font: isUsd ? 'F2' : 'F1'},
            {
              text:
                line.unitPriceUsdCents !== null && line.unitPriceUsdCents !== undefined
                  ? formatUsd(line.unitPriceUsdCents).replace(' $', '$')
                  : '',
              rgb: PDF_COLORS.textMuted,
            },
            {text: unitBs},
            {text: amountText, font: isUsd ? 'F1' : 'F2'},
          ];

      y = drawTableRow(canvas, spec, y, idx, nameLines, cells);
    }

    // Cierre inferior de la tabla
    canvas.line(
      spec.marginX,
      y,
      spec.marginX + spec.tableWidth,
      y,
      PDF_COLORS.outerBorder,
      0.7
    );

    // Total Bs al final de la factura
    if (y < 92) {
      canvas = new PdfPageCanvas();
      pages.push({canvas, marginX: spec.marginX, tableWidth: spec.tableWidth});
      y = drawHeader(canvas, 'FACTURA INTERNA DE COMPRA', true, spec);
    }
    const summaryH = 28;
    const summaryBottom = y - 8 - summaryH;
    const usdCount = doc.invoiceLines.filter((l) => l.currencyTag === 'USD').length;
    canvas.rectFill(spec.marginX, summaryBottom, spec.tableWidth, summaryH, PDF_COLORS.summaryBg);
    canvas.rectStroke(spec.marginX, summaryBottom, spec.tableWidth, summaryH, PDF_COLORS.outerBorder, 0.7);
    canvas.text(
      `Líneas: ${doc.invoiceLines.length}  ·  En USD (excluidas del total): ${usdCount}`,
      spec.marginX + 10,
      summaryBottom + 10,
      8.3,
      'F1',
      PDF_COLORS.textMuted
    );
    canvas.textRight(
      `TOTAL BS: ${formatBs(doc.totalBsCents ?? 0)}`,
      spec.marginX + spec.tableWidth - 10,
      summaryBottom + 9.5,
      11,
      'F2',
      accent
    );
    if (usdCount > 0) {
      canvas.text(
        '* Las líneas marcadas USD conservan su importe de referencia Bs sin conversión y no suman al total Bs.',
        spec.marginX,
        summaryBottom - 12,
        7.6,
        'F1',
        PDF_COLORS.textMuted
      );
    }
  }

  // === SECCIÓN 2: CONSTANCIA DE CONSULTA (siempre en página nueva si hubo factura) ===
  if (doc.hasConstancia) {
    const spec = CONSULT_TABLE_SPEC;
    const productMaxTextWidth = spec.columns[0].width - spec.padX * 2;
    let canvas = new PdfPageCanvas();
    pages.push({canvas, marginX: spec.marginX, tableWidth: spec.tableWidth});
    let y = drawHeader(canvas, 'CONSTANCIA DE CONSULTA', false, spec);
    y = drawTableHeader(canvas, spec, y);

    for (let idx = 0; idx < doc.constanciaLines.length; idx++) {
      const line = doc.constanciaLines[idx];
      const nameLines = wrapTextByWidth(line.name, productMaxTextWidth, spec.bodyFontSize, 'F1');
      const rowHeight = measureTableRowHeight(spec, nameLines);

      if (y - rowHeight < 70) {
        canvas.line(
          spec.marginX,
          y,
          spec.marginX + spec.tableWidth,
          y,
          PDF_COLORS.outerBorder,
          0.7
        );
        canvas = new PdfPageCanvas();
        pages.push({canvas, marginX: spec.marginX, tableWidth: spec.tableWidth});
        y = drawHeader(canvas, 'CONSTANCIA DE CONSULTA', true, spec);
        y = drawTableHeader(canvas, spec, y);
      }

      y = drawTableRow(canvas, spec, y, idx, nameLines, [
        {text: String(line.quantity), font: 'F2'},
      ]);
    }

    canvas.line(
      spec.marginX,
      y,
      spec.marginX + spec.tableWidth,
      y,
      PDF_COLORS.outerBorder,
      0.7
    );

    const summaryH = 24;
    const summaryBottom = y - 8 - summaryH;
    canvas.rectFill(spec.marginX, summaryBottom, spec.tableWidth, summaryH, PDF_COLORS.summaryBg);
    canvas.rectStroke(spec.marginX, summaryBottom, spec.tableWidth, summaryH, PDF_COLORS.outerBorder, 0.7);
    canvas.text(
      `Total de líneas consultadas: ${doc.constanciaLines.length} (sin total monetario).`,
      spec.marginX + 10,
      summaryBottom + 8.5,
      8.6,
      'F2',
      PDF_COLORS.textMain
    );
  }

  // Pie con número de página en cada hoja
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    p.canvas.text(
      `${doc.distributorName}  ·  ${doc.code}  ·  Documento interno no fiscal`,
      p.marginX,
      24,
      7.4,
      'F1',
      PDF_COLORS.textFooter
    );
    p.canvas.textRight(
      `Página ${i + 1} de ${pages.length}`,
      p.marginX + p.tableWidth,
      24,
      7.4,
      'F1',
      PDF_COLORS.textFooter
    );
  }

  return compilePdfDocument(pages.map((p) => p.canvas));
}
