// Aritmética decimal exacta con BigInt (Secciones 10 y 14.2)
// Importes almacenados como enteros en céntimos. Redondeo mitad hacia arriba (ROUND_HALF_UP).

export const MAX_UNITS_LIMIT = 1_000_000;
export const MAX_PERCENT_BPS = 1_000_000; // Hasta 10000.00% límite técnico superior documentado

/**
 * Divide numerator / denominator (BigInt >= 0, denominator > 0) con redondeo mitad hacia arriba.
 */
export function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new Error('Divisor debe ser positivo');
  }
  if (numerator >= 0n) {
    return (numerator * 2n + denominator) / (denominator * 2n);
  }
  const abs = -numerator;
  return -((abs * 2n + denominator) / (denominator * 2n));
}

/**
 * Parsea un string numérico decimal (con punto o coma, y espacios/puntos de miles opcionales)
 * y devuelve su valor exacto en céntimos (escala 2).
 */
export function parseDecimalToCents(raw: string): number | null {
  const cleaned = raw.replace(/[\s\u00A0\u202F]/g, '').replace(/Bs\.?/gi, '').replace(/\$/g, '').trim();
  if (!cleaned) return null;

  let normalized = cleaned;
  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');

  if (lastComma !== -1 && lastDot !== -1) {
    if (lastComma > lastDot) {
      // Formato 1.234,56
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // Formato 1,234.56
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (lastComma !== -1) {
    const parts = cleaned.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      normalized = parts[0] + '.' + parts[1];
    } else if (parts.every((p, idx) => (idx === 0 ? /^\d{1,3}$/.test(p) : /^\d{3}$/.test(p)))) {
      normalized = parts.join('');
    } else {
      return null;
    }
  } else if (lastDot !== -1) {
    const parts = cleaned.split('.');
    if (parts.length > 2) {
      if (parts.slice(1).every((p) => /^\d{3}$/.test(p))) {
        normalized = parts.join('');
      } else {
        return null;
      }
    }
  }

  if (!/^\d+(\.\d+)?$/.test(normalized)) return null;
  const [intPart, fracPart = ''] = normalized.split('.');
  const fracBig = BigInt((fracPart + '000').slice(0, fracPart.length > 2 ? fracPart.length : 2));
  if (fracPart.length <= 2) {
    const padded = (fracPart + '00').slice(0, 2);
    const total = BigInt(intPart) * 100n + BigInt(padded);
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return Number(total);
  }
  // Si trae más de 2 decimales, redondear mitad hacia arriba exacto
  const scale = 10n ** BigInt(fracPart.length);
  const num = BigInt(intPart) * scale + BigInt(fracPart);
  void fracBig;
  const cents = divRoundHalfUp(num * 100n, scale);
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(cents);
}

/**
 * Parsea un decimal con hasta 2 decimales y devuelve basis points (x100).
 * Ej: "12.86" -> 1286, "30" -> 3000, "0" -> 0.
 */
export function parsePercentToBps(raw: string): {ok: true; bps: number} | {ok: false; error: string} {
  const cleaned = raw.trim().replace(',', '.').replace(/%$/, '').trim();
  if (!cleaned) return {ok: false, error: 'El porcentaje es obligatorio.'};
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    return {ok: false, error: 'El porcentaje debe ser un número no negativo con hasta dos decimales.'};
  }
  const [intPart, fracPart = ''] = cleaned.split('.');
  const padded = (fracPart + '00').slice(0, 2);
  const bpsBig = BigInt(intPart) * 100n + BigInt(padded);
  if (bpsBig < 0n || bpsBig > BigInt(MAX_PERCENT_BPS)) {
    return {ok: false, error: 'El porcentaje debe estar entre 0 y 10000.'};
  }
  return {ok: true, bps: Number(bpsBig)};
}

/**
 * Conversión W&E USD (céntimos) × Tasa Bs (céntimos) -> Bs (céntimos) con ROUND_HALF_UP.
 */
export function convertUsdCentsToBsCents(usdCents: number, rateCents: number): number {
  const numerator = BigInt(usdCents) * BigInt(rateCents);
  return Number(divRoundHalfUp(numerator, 100n));
}

/**
 * §14.2 Precio unitario base = P / U (redondeado a céntimos, mitad hacia arriba).
 */
export function calcUnitBaseBsCents(priceBsCents: number, units: number): number {
  if (!Number.isInteger(units) || units <= 0) {
    throw new Error('Las unidades deben ser un entero positivo.');
  }
  return Number(divRoundHalfUp(BigInt(priceBsCents), BigInt(units)));
}

/**
 * §14.2 Precio unitario de venta = [P × (1 + p/100)] / U
 * NO redondea primero el precio unitario base: usa la fórmula completa y redondea una vez al final.
 * p se recibe en bps (1% = 100 bps, 12.50% = 1250 bps).
 */
export function calcUnitSaleBsCents(priceBsCents: number, pctBps: number, units: number): number {
  if (!Number.isInteger(units) || units <= 0) {
    throw new Error('Las unidades deben ser un entero positivo.');
  }
  if (!Number.isInteger(pctBps) || pctBps < 0) {
    throw new Error('El porcentaje debe ser no negativo.');
  }
  const numerator = BigInt(priceBsCents) * BigInt(10000 + pctBps);
  const denominator = BigInt(10000) * BigInt(units);
  return Number(divRoundHalfUp(numerator, denominator));
}

/**
 * §17 Importe de línea de compra = precio documental Bs de la variante × cantidad solicitada.
 */
export function calcLineAmountBsCents(unitVariantBsCents: number, qty: number): number {
  const res = BigInt(unitVariantBsCents) * BigInt(qty);
  if (res > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('El importe excede el límite numérico.');
  }
  return Number(res);
}

/**
 * Formatea céntimos con separador de miles '.' y decimal ','.
 * Ej: 693750 -> "6.937,50"
 */
export function formatCentsPlain(cents: number): string {
  const neg = cents < 0;
  const abs = Math.abs(Math.trunc(cents));
  const intPart = Math.floor(abs / 100);
  const fracPart = String(abs % 100).padStart(2, '0');
  const intStr = intPart.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${neg ? '-' : ''}${intStr},${fracPart}`;
}

export function formatBs(cents: number): string {
  return `${formatCentsPlain(cents)} Bs`;
}

export function formatUsd(cents: number): string {
  const neg = cents < 0;
  const abs = Math.abs(Math.trunc(cents));
  const intPart = Math.floor(abs / 100);
  const fracPart = String(abs % 100).padStart(2, '0');
  const intStr = intPart.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${neg ? '-' : ''}${intStr},${fracPart} $`;
}

export function formatPercentFromBps(bps: number): string {
  const intPart = Math.floor(bps / 100);
  const fracPart = bps % 100;
  if (fracPart === 0) return `${intPart}%`;
  const fracStr = String(fracPart).padStart(2, '0').replace(/0+$/, '');
  return `${intPart},${fracStr}%`;
}

export function bpsToInputString(bps: number): string {
  const intPart = Math.floor(bps / 100);
  const fracPart = bps % 100;
  if (fracPart === 0) return String(intPart);
  return `${intPart}.${String(fracPart).padStart(2, '0').replace(/0+$/, '')}`;
}
