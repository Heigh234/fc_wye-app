import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  convertUsdCentsToBsCents,
  parseDecimalToCents,
  parsePercentToBps,
} from '../../shared/money.ts';
import {normalizeIdentity, toPdfName} from '../../shared/normalize.ts';

export interface WyeParsedPriceTier {
  usdCents: number;
  bsCents: number;
  quantity: number;
  sourceUnit: string;
}

export interface WyeParsedProduct {
  sourceName: string; // nombre documental en mayúsculas
  normalizedName: string; // identidad §7.4
  category: string;
  discountBps: number; // estrictamente informativo
  retailPrice: {usdCents: number; bsCents: number};
  price2: WyeParsedPriceTier;
  price3: WyeParsedPriceTier;
  page: number;
}

export interface WyeParseResult {
  distributorId: 'wye';
  documentDate: null; // §11 siempre null
  rateCents: number;
  pageCount: number;
  rawRowCount: number;
  products: WyeParsedProduct[];
  diagnostics: string[];
}

interface PdfToken {
  x: number;
  y: number;
  w: number;
  str: string;
}

function groupTokensByLine(tokens: PdfToken[], tolerance = 3.2): PdfToken[][] {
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

function parseUsdPrice(text: string, label: string, page: number, productName: string): number {
  const cleaned = text.trim();
  const m = /^([\d\s.,]+)\s*\$$/.exec(cleaned);
  if (!m) {
    throw new Error(`Precio USD inválido (${label}) en página ${page} para "${productName}": "${cleaned}".`);
  }
  const cents = parseDecimalToCents(m[1]);
  if (cents === null || cents <= 0) {
    throw new Error(`Importe USD inválido (${label}) en página ${page} para "${productName}": "${cleaned}".`);
  }
  return cents;
}

function parseQtyUnit(text: string, label: string, page: number, productName: string): {quantity: number; sourceUnit: string} {
  const cleaned = text.trim().replace(/\s+/g, ' ');
  const m = /^(\d+)\s+(.+)$/.exec(cleaned);
  if (!m) {
    throw new Error(`Cantidad/unidad inválida (${label}) en página ${page} para "${productName}": "${cleaned}".`);
  }
  const qty = Number(m[1]);
  if (!Number.isInteger(qty) || qty <= 0) {
    throw new Error(`Cantidad no positiva (${label}) en página ${page} para "${productName}": "${cleaned}".`);
  }
  return {quantity: qty, sourceUnit: m[2].trim()};
}

export async function parseWyePdf(pdfBytes: Uint8Array): Promise<WyeParseResult> {
  if (!pdfBytes || pdfBytes.byteLength < 100) {
    throw new Error('El archivo PDF está vacío o es demasiado pequeño.');
  }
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
    let currentCategory = '';
    let rawRowCount = 0;
    const diagnostics: string[] = [];
    const seenIdentities = new Map<string, number>();
    const products: WyeParsedProduct[] = [];
    let sawEndMarker = false;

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

      if (/DISTRIBUIDORA Y COMERCIALIZADORA FC/i.test(fullPageText)) {
        throw new Error('Este PDF corresponde a Bodega FC, no a La Mano de Dios - W&E.');
      }

      if (/INVERSIONES\s+DE\s+LA\s+MANO\s+DE\s+DIOS\s+W&E/i.test(fullPageText)) {
        headerConfirmed = true;
      }

      const rateMatch = /Tasa\s+del\s+BCV\s*:\s*([\d\s.,]+)\s*Bs\.?/i.exec(fullPageText);
      if (rateMatch) {
        const parsedRate = parseDecimalToCents(rateMatch[1]);
        if (parsedRate === null || parsedRate <= 0) {
          throw new Error(`Tasa BCV inválida en página ${p} de W&E: "${rateMatch[1]}".`);
        }
        if (rateCents === null) {
          rateCents = parsedRate;
        } else if (rateCents !== parsedRate) {
          throw new Error(`Tasa BCV inconsistente en página ${p} de W&E.`);
        }
      }

      for (const row of rows) {
        const lineText = row.map((t) => t.str.trim()).join(' ').replace(/\s+/g, ' ').trim();
        if (!lineText) continue;

        // Omitir encabezados y pies conocidos
        if (
          /^LISTA DE PRECIOS ACTUALIZADA$/i.test(lineText) ||
          /^INVERSIONES DE LA MANO DE DIOS W&E/i.test(lineText) ||
          /^Todos Nuestros Precios se Rigen/i.test(lineText) ||
          /^Reporte Generado por Siscav\.?/i.test(lineText) ||
          /^NOMBRE\s+DETAL\s+PRECIO\s*2\s+PRECIO\s*3\s+DESCTO\.?$/i.test(lineText)
        ) {
          continue;
        }

        if (/^Fin de los Registros\.?$/i.test(lineText)) {
          sawEndMarker = true;
          continue;
        }

        // Detectar encabezado de categoría centrado (sin $ ni %)
        const hasMoneyOrPct = /\$|%/.test(lineText);
        if (!hasMoneyOrPct && row.length <= 4 && row[0].x >= 100 && row[0].x <= 420) {
          currentCategory = lineText.toUpperCase();
          continue;
        }

        if (!hasMoneyOrPct) {
          throw new Error(`Contenido sin clasificar en página ${p} de W&E: "${lineText}".`);
        }

        if (!currentCategory) {
          throw new Error(`Producto sin categoría en página ${p} de W&E: "${lineText}".`);
        }

        // Extraer columnas por coordenadas X medidas en el PDF real:
        // Nombre: x < 285
        // DETAL: 285 <= x < 350
        // PRECIO 2 price: 350 <= x < 400
        // PRECIO 2 qty/unit: 400 <= x < 455
        // PRECIO 3 price: 455 <= x < 505
        // PRECIO 3 qty/unit + DESCTO: x >= 505
        const nameText = row.filter((t) => t.x < 285).map((t) => t.str.trim()).join(' ').trim();
        const detalText = row.filter((t) => t.x >= 285 && t.x < 350).map((t) => t.str.trim()).join(' ').trim();
        const p2PriceText = row.filter((t) => t.x >= 350 && t.x < 400).map((t) => t.str.trim()).join(' ').trim();
        const p2QtyText = row.filter((t) => t.x >= 400 && t.x < 455).map((t) => t.str.trim()).join(' ').trim();
        const p3PriceText = row.filter((t) => t.x >= 455 && t.x < 505).map((t) => t.str.trim()).join(' ').trim();
        const tailText = row.filter((t) => t.x >= 505).map((t) => t.str.trim()).join(' ').replace(/\s+/g, ' ').trim();

        if (!nameText || !detalText || !p2PriceText || !p2QtyText || !p3PriceText || !tailText) {
          throw new Error(`Fila W&E incompleta en página ${p}: "${lineText}".`);
        }

        // Parsear cola: "<qty> <unit> <descto> %"
        const tailMatch = /^(\d+)\s+(.+?)\s+([\d.,]+)\s*%$/.exec(tailText);
        if (!tailMatch) {
          throw new Error(`Precio 3 / Descuento inválido en página ${p} para "${nameText}": "${tailText}".`);
        }

        const retailUsdCents = parseUsdPrice(detalText, 'DETAL', p, nameText);
        const p2UsdCents = parseUsdPrice(p2PriceText, 'Precio 2', p, nameText);
        const p2Qty = parseQtyUnit(p2QtyText, 'Precio 2', p, nameText);
        const p3UsdCents = parseUsdPrice(p3PriceText, 'Precio 3', p, nameText);
        const p3QtyNum = Number(tailMatch[1]);
        const p3SourceUnit = tailMatch[2].trim();
        if (!Number.isInteger(p3QtyNum) || p3QtyNum <= 0 || !p3SourceUnit) {
          throw new Error(`Cantidad/unidad inválida (Precio 3) en página ${p} para "${nameText}": "${tailText}".`);
        }

        const pctParsed = parsePercentToBps(tailMatch[3]);
        if (!pctParsed.ok) {
          throw new Error(`Descuento inválido en página ${p} para "${nameText}": "${tailMatch[3]}".`);
        }

        if (rateCents === null) {
          throw new Error(`Se encontraron productos antes de la tasa BCV en página ${p} de W&E.`);
        }

        const sourceName = toPdfName(nameText);
        const normalizedName = normalizeIdentity(nameText);
        if (!normalizedName) {
          throw new Error(`Nombre vacío en página ${p} de W&E.`);
        }

        // §7.3 & §7.4 En W&E cualquier duplicado normalizado rechaza la carga completa
        if (seenIdentities.has(normalizedName)) {
          throw new Error(
            `Producto duplicado detectado en W&E: "${sourceName}" (página ${p}, ya visto en página ${seenIdentities.get(normalizedName)}). Carga rechazada.`
          );
        }
        seenIdentities.set(normalizedName, p);

        rawRowCount++;
        products.push({
          sourceName,
          normalizedName,
          category: currentCategory,
          discountBps: pctParsed.bps,
          retailPrice: {
            usdCents: retailUsdCents,
            bsCents: convertUsdCentsToBsCents(retailUsdCents, rateCents),
          },
          price2: {
            usdCents: p2UsdCents,
            bsCents: convertUsdCentsToBsCents(p2UsdCents, rateCents),
            quantity: p2Qty.quantity,
            sourceUnit: p2Qty.sourceUnit,
          },
          price3: {
            usdCents: p3UsdCents,
            bsCents: convertUsdCentsToBsCents(p3UsdCents, rateCents),
            quantity: p3QtyNum,
            sourceUnit: p3SourceUnit,
          },
          page: p,
        });
      }

      if (typeof page.cleanup === 'function') {
        page.cleanup();
      }
    }

    if (!headerConfirmed) {
      throw new Error('No se encontró el encabezado oficial de La Mano de Dios - W&E en el PDF.');
    }
    if (rateCents === null) {
      throw new Error('No se encontró la tasa del BCV en el PDF de W&E.');
    }
    if (products.length === 0) {
      throw new Error('El PDF de W&E no contiene productos válidos.');
    }
    if (!sawEndMarker) {
      diagnostics.push('No se detectó el marcador "Fin de los Registros."; se procesaron todas las páginas.');
    }

    return {
      distributorId: 'wye',
      documentDate: null,
      rateCents,
      pageCount,
      rawRowCount,
      products,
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
