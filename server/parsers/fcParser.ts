import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import {parseDecimalToCents} from '../../shared/money.ts';
import {
  normalizeIdentity,
  parseAndValidateFcDate,
  toDisplayName,
  toPdfName,
} from '../../shared/normalize.ts';

export interface FcParsedProduct {
  sourceName: string; // identidad normalizada §7.4
  pdfName: string; // documental §7.5 (catálogo, compra, factura)
  displayName: string; // formateado §7.5
  boxPriceBsCents: number;
  page: number;
}

export interface FcParseResult {
  distributorId: 'fc';
  documentDateIso: string;
  documentDateDisplay: string;
  rateCents: number;
  pageCount: number;
  rawRowCount: number;
  duplicateCount: number;
  products: FcParsedProduct[];
  diagnostics: string[];
}

interface PdfToken {
  x: number;
  y: number;
  w: number;
  str: string;
}

function groupTokensByLine(tokens: PdfToken[], tolerance = 3): PdfToken[][] {
  const sorted = [...tokens].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: PdfToken[][] = [];
  for (const tok of sorted) {
    const last = rows[rows.length - 1];
    if (!last || Math.abs(last[0].y - tok.y) > tolerance) {
      rows.push([tok]);
    } else {
      last.push(tok);
    }
  }
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
  }
  return rows;
}

export async function parseFcPdf(
  pdfBytes: Uint8Array,
  now: Date = new Date()
): Promise<FcParseResult> {
  if (!pdfBytes || pdfBytes.byteLength < 100) {
    throw new Error('El archivo PDF está vacío o es demasiado pequeño.');
  }
  // Validar firma %PDF-
  const headerSig = new TextDecoder('ascii').decode(pdfBytes.slice(0, 5));
  if (headerSig !== '%PDF-') {
    throw new Error('El archivo no es un PDF válido.');
  }

  let task: ReturnType<typeof pdfjsLib.getDocument> | null = null;
  try {
    const copy = new Uint8Array(pdfBytes);
    task = pdfjsLib.getDocument({
      data: copy,
      verbosity: 0,
      disableFontFace: true,
      useSystemFonts: false,
    });
    const doc = await task.promise;
    const pageCount = doc.numPages;
    if (pageCount <= 0) {
      throw new Error('El PDF no contiene páginas.');
    }

    let headerConfirmed = false;
    let rateCents: number | null = null;
    let docDateIso: string | null = null;
    let docDateDisplay: string | null = null;
    let rawRowCount = 0;
    let sawEndMarker = false;
    const diagnostics: string[] = [];
    const byIdentity = new Map<string, FcParsedProduct>();
    let duplicateCount = 0;

    for (let p = 1; p <= pageCount; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const tokens: PdfToken[] = [];
      for (const item of tc.items) {
        if (!('str' in item)) continue;
        const text = item.str;
        if (!text || !text.trim()) continue;
        tokens.push({
          x: item.transform[4],
          y: item.transform[5],
          w: item.width,
          str: text,
        });
      }

      const rows = groupTokensByLine(tokens, 3.2);
      const fullPageText = rows.map((r) => r.map((t) => t.str).join(' ')).join('\n');

      if (/MANO DE DIOS|W&E/i.test(fullPageText)) {
        throw new Error('Este PDF corresponde a La Mano de Dios - W&E, no a Bodega FC.');
      }

      if (/DISTRIBUIDORA Y COMERCIALIZADORA FC/i.test(fullPageText)) {
        headerConfirmed = true;
      }

      const rateMatch = /TASA\s+DEL\s+DIA\s*\(BCV\)\s*:\s*([\d\s.,]+)\s*Bs/i.exec(fullPageText);
      if (rateMatch) {
        const parsedRate = parseDecimalToCents(rateMatch[1]);
        if (parsedRate === null || parsedRate <= 0) {
          throw new Error(`Tasa BCV inválida en página ${p}: "${rateMatch[1]}".`);
        }
        if (rateCents === null) {
          rateCents = parsedRate;
        } else if (rateCents !== parsedRate) {
          throw new Error(`Tasa BCV inconsistente en página ${p}.`);
        }
      }

      const dateMatch = /FECHA\s*:\s*(\d{2}\/\d{2}\/\d{4})/i.exec(fullPageText);
      if (dateMatch) {
        const validated = parseAndValidateFcDate(dateMatch[1], now);
        if (!validated.valid) {
          throw new Error(validated.error);
        }
        if (docDateIso === null) {
          docDateIso = validated.isoDate;
          docDateDisplay = validated.ddmmyyyy;
        } else if (docDateIso !== validated.isoDate) {
          throw new Error(`Fecha documental FC inconsistente en página ${p}: ${dateMatch[1]}.`);
        }
      }

      let inTable = false;
      for (const row of rows) {
        const lineText = row.map((t) => t.str.trim()).join(' ').replace(/\s+/g, ' ').trim();
        if (!lineText) continue;

        if (/^DESCRIPCION DEL PRODUCTO\b/i.test(lineText)) {
          inTable = true;
          continue;
        }
        if (/^\*?Fin de los Registros\*?$/i.test(lineText)) {
          sawEndMarker = true;
          inTable = false;
          continue;
        }
        if (/^Reporte Generado por Siscav\.?/i.test(lineText) || /\bPag\.\s*:/i.test(lineText)) {
          continue;
        }
        if (!inTable) {
          continue;
        }

        // Separar por coordenada X: descripción (< 460) y precio Bs (>= 460)
        const nameParts = row.filter((t) => t.x < 460).map((t) => t.str.trim()).filter(Boolean);
        const priceParts = row.filter((t) => t.x >= 460).map((t) => t.str.trim()).filter(Boolean);

        if (nameParts.length === 0 || priceParts.length === 0) {
          throw new Error(`Fila incompleta o sin precio en página ${p} de FC: "${lineText}".`);
        }

        const rawName = nameParts.join(' ');
        const rawPrice = priceParts.join(' ');
        const priceMatch = /([\d\s.,]+)\s*Bs\.?$/i.exec(rawPrice);
        if (!priceMatch) {
          throw new Error(`Precio Bs inválido en página ${p} de FC para "${rawName}": "${rawPrice}".`);
        }
        const boxPriceBsCents = parseDecimalToCents(priceMatch[1]);
        if (boxPriceBsCents === null || boxPriceBsCents <= 0) {
          throw new Error(`Importe Bs inválido en página ${p} de FC para "${rawName}": "${rawPrice}".`);
        }

        const pdfName = toPdfName(rawName);
        const displayName = toDisplayName(rawName);
        const sourceName = normalizeIdentity(rawName);

        if (!sourceName) {
          throw new Error(`Nombre de producto vacío en página ${p} de FC.`);
        }

        rawRowCount++;
        if (byIdentity.has(sourceName)) {
          duplicateCount++;
          diagnostics.push(`Duplicado FC normalizado "${sourceName}" en pág. ${p}; prevalece el último.`);
        }
        byIdentity.set(sourceName, {
          sourceName,
          pdfName,
          displayName,
          boxPriceBsCents,
          page: p,
        });
      }

      if (typeof page.cleanup === 'function') {
        page.cleanup();
      }
    }

    if (!headerConfirmed) {
      throw new Error('No se encontró el encabezado oficial de Bodega FC en el PDF.');
    }
    if (rateCents === null) {
      throw new Error('No se encontró una tasa del día (BCV) válida en el PDF de FC.');
    }
    if (docDateIso === null || docDateDisplay === null) {
      throw new Error('No se encontró la fecha documental (FECHA: dd/mm/aaaa) en el PDF de FC.');
    }
    if (byIdentity.size === 0) {
      throw new Error('El PDF de FC no contiene productos válidos.');
    }
    if (!sawEndMarker) {
      diagnostics.push('No se detectó el marcador "*Fin de los Registros*"; se verificaron todas las páginas.');
    }

    return {
      distributorId: 'fc',
      documentDateIso: docDateIso,
      documentDateDisplay: docDateDisplay,
      rateCents,
      pageCount,
      rawRowCount,
      duplicateCount,
      products: [...byIdentity.values()],
      diagnostics,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(msg, {cause: err});
  } finally {
    if (task) {
      await task.destroy().catch(() => {});
    }
  }
}
