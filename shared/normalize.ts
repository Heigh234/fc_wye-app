// Reglas de normalización, nombres y fechas (Secciones 7.4, 7.5, 7.6, 15, 16 y 18.1)

const CARACAS_TZ = 'America/Caracas';

/**
 * §7.5 pdfName: espacios colapsados y mayúsculas.
 * Conserva puntos y comas decimales tal como vienen en el PDF.
 */
export function toPdfName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().toUpperCase();
}

/**
 * §7.5 displayName: igual que pdfName, pero coma decimal entre dígitos -> punto
 * y ´ / ’ -> apóstrofo ASCII '.
 */
export function toDisplayName(raw: string): string {
  const step1 = raw.normalize('NFC').replace(/[\u00B4\u2019]/g, "'");
  const step2 = step1.replace(/\s+/g, ' ').trim().toUpperCase();
  return replaceDecimalCommas(step2);
}

function replaceDecimalCommas(text: string): string {
  let prev = '';
  let curr = text;
  while (curr !== prev) {
    prev = curr;
    curr = curr.replace(/(\d),(\d)/g, '$1.$2');
  }
  return curr;
}

/**
 * §7.4 Normalización de identidad de producto (FC y W&E).
 * Pasos exactos en orden:
 * 1. NFC
 * 2. ´ y ’ -> '
 * 3. Mayúsculas
 * 4. Colapsar espacios y recortar extremos
 * 5. Coma decimal entre dígitos -> punto
 */
export function normalizeIdentity(raw: string): string {
  const s1 = raw.normalize('NFC');
  const s2 = s1.replace(/[\u00B4\u2019]/g, "'");
  const s3 = s2.toUpperCase();
  const s4 = s3.replace(/\s+/g, ' ').trim();
  return replaceDecimalCommas(s4);
}

/**
 * §7.5 Nombres personalizados de Mi Tienda y manuales de consulta.
 */
export function toUpperClean(raw: string): string {
  return raw.normalize('NFC').replace(/\s+/g, ' ').trim().toUpperCase();
}

/**
 * §15 / §18.1 Normalización para búsqueda multipalabra y duplicados de consulta:
 * sin distinción de mayúsculas ni tildes, espacios colapsados.
 */
export function normalizeForSearch(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u00B4\u2019]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchesMultiWordSearch(haystack: string, query: string): boolean {
  const normQuery = normalizeForSearch(query);
  if (!normQuery) return true;
  const tokens = normQuery.split(' ').filter(Boolean);
  const normHaystack = normalizeForSearch(haystack);
  return tokens.every((t) => normHaystack.includes(t));
}

export function normalizeConsultationKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u00B4\u2019]/g, "'")
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Fecha/hora en zona America/Caracas.
 */
export function getCaracasParts(date: Date = new Date()): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const dtf = new Intl.DateTimeFormat('en-CA', {
    timeZone: CARACAS_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = dtf.formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
  const h = get('hour');
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: h === 24 ? 0 : h,
    minute: get('minute'),
    second: get('second'),
  };
}

export function getCaracasDateString(date: Date = new Date()): string {
  const {year, month, day} = getCaracasParts(date);
  return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
}

export function getCaracasIsoDate(date: Date = new Date()): string {
  const {year, month, day} = getCaracasParts(date);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function formatCaracasDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('es-VE', {
    timeZone: CARACAS_TZ,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(d);
}

function addDaysToIsoDate(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

/**
 * §7.6 Validación fecha documental FC:
 * - Formato exacto dd/mm/aaaa
 * - Fecha real de calendario
 * - No posterior a mañana en America/Caracas
 * - Sin límite hacia atrás
 */
export function parseAndValidateFcDate(
  raw: string,
  now: Date = new Date()
): {valid: true; ddmmyyyy: string; isoDate: string} | {valid: false; error: string} {
  const trimmed = raw.trim();
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
  if (!match) {
    return {valid: false, error: `Fecha FC inválida: "${raw}". Debe usar formato dd/mm/aaaa.`};
  }
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1900) {
    return {valid: false, error: `Fecha FC fuera de rango: "${raw}".`};
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return {valid: false, error: `Fecha FC inexistente en el calendario: "${raw}".`};
  }
  const isoDate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const todayCaracas = getCaracasIsoDate(now);
  const tomorrowCaracas = addDaysToIsoDate(todayCaracas, 1);
  if (isoDate > tomorrowCaracas) {
    return {
      valid: false,
      error: `La fecha documental FC (${trimmed}) es posterior a mañana en America/Caracas.`,
    };
  }
  return {valid: true, ddmmyyyy: trimmed, isoDate};
}

export function isoDateToDdMmYyyy(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return isoDate;
  return `${m[3]}/${m[2]}/${m[1]}`;
}
