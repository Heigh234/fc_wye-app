import crypto from 'node:crypto';
import fs from 'node:fs';
import {promisify} from 'node:util';
import zlib from 'node:zlib';
import {Router, type Request, type Response} from 'express';
import {acceptsGzip} from '../httpPerf.ts';
import multer from 'multer';
import {
  calcLineAmountBsCents,
  MAX_UNITS_LIMIT,
  parsePercentToBps,
} from '../../shared/money.ts';
import {
  getCaracasDateString,
  getCaracasIsoDate,
  matchesMultiWordSearch,
  normalizeConsultationKey,
  toUpperClean,
} from '../../shared/normalize.ts';
import {
  DISTRIBUTOR_LABELS,
  type CurrencyTag,
  type DistributorId,
  type DistributorInfo,
  type DocumentSnapshotLine,
  type FcCatalogItem,
  type FinalDocumentDTO,
  type ListDetailDTO,
  type ListItemDTO,
  type ListSection,
  type ListSummaryDTO,
  type ListType,
  type PdfLoadRecord,
  type PriceComparison,
  type PurchaseVariantKey,
  type ShopItemDTO,
  type WyeCatalogItem,
  type WyeVariantKey,
} from '../../shared/types.ts';
import {getDb, resolvePrivatePdfPath, withImmediateTransaction} from '../db.ts';
import {confirmPendingReplacement, kickPdfWorker, recoverStalePdfJobs} from '../pdfWorker.ts';
import {generateDocumentPdf} from '../pdfWriter.ts';
import {sha256Hex} from '../security.ts';
import {requireAuth} from './authRoutes.ts';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB estricto

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {fileSize: MAX_UPLOAD_BYTES, files: 1},
});

function parseDistributor(raw: string | string[] | undefined): DistributorId | null {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (val === 'fc' || val === 'wye') return val;
  return null;
}

function getParamStr(raw: string | string[] | undefined): string {
  return Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
}

function makeCompare(
  currBs: number | null,
  prevBs: number | null,
  currQty?: number | null,
  prevQty?: number | null
): PriceComparison {
  if (currBs === null || prevBs === null) return {status: 'none', prevBsCents: null};
  if (
    currQty !== undefined &&
    prevQty !== undefined &&
    currQty !== null &&
    prevQty !== null &&
    currQty !== prevQty
  ) {
    return {
      status: 'presentation_changed',
      prevBsCents: prevBs,
      prevQuantity: prevQty,
      currQuantity: currQty,
    };
  }
  if (currBs > prevBs) return {status: 'up', prevBsCents: prevBs};
  if (currBs < prevBs) return {status: 'down', prevBsCents: prevBs};
  return {status: 'same', prevBsCents: prevBs};
}

function generateDocumentCode(dist: DistributorId): string {
  const prefix = dist === 'fc' ? 'FC' : 'WE';
  const datePart = getCaracasIsoDate().replace(/-/g, '');
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `${prefix}-${datePart}-${rand}`;
}

function buildDocumentDTO(row: {
  id: string;
  code: string;
  list_id: string;
  distributor_id: DistributorId;
  list_name: string;
  list_type: ListType;
  has_invoice: number;
  has_constancia: number;
  finalized_at: string;
  finalized_by_email: string;
  rate_cents: number | null;
  document_date_iso: string | null;
  document_date_display: string | null;
  total_bs_cents: number | null;
  invoice_lines_json: string;
  constancia_lines_json: string;
}): FinalDocumentDTO {
  return {
    id: row.id,
    code: row.code,
    listId: row.list_id,
    distributorId: row.distributor_id,
    distributorName: DISTRIBUTOR_LABELS[row.distributor_id].name,
    listName: row.list_name,
    listType: row.list_type,
    hasInvoice: row.has_invoice === 1,
    hasConstancia: row.has_constancia === 1,
    finalizedAt: row.finalized_at,
    finalizedByEmail: row.finalized_by_email,
    rateCents: row.rate_cents,
    documentDateIso: row.distributor_id === 'fc' ? row.document_date_iso : null,
    documentDateDisplay: row.distributor_id === 'fc' ? row.document_date_display : null,
    totalBsCents: row.total_bs_cents,
    invoiceLines: JSON.parse(row.invoice_lines_json) as DocumentSnapshotLine[],
    constanciaLines: JSON.parse(row.constancia_lines_json) as DocumentSnapshotLine[],
  };
}

function validatePositiveInt(val: unknown, max = MAX_UNITS_LIMIT): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  if (!Number.isInteger(num) || num <= 0 || num > max) return null;
  return num;
}

function computeListDetail(dist: DistributorId, listId: string): ListDetailDTO | null {
  const db = getDb();
  const listRow = db
    .prepare('SELECT * FROM lists WHERE id = ? AND distributor_id = ?')
    .get(listId, dist) as
    | {
        id: string;
        distributor_id: DistributorId;
        name: string;
        type: ListType;
        status: 'open' | 'finalized';
        version: number;
        last_synced_load_id: string | null;
        catalog_changed_notice: number;
        created_at: string;
        finalized_at: string | null;
      }
    | undefined;
  if (!listRow) return null;

  const distRow = db
    .prepare('SELECT active_load_id FROM distributors WHERE id = ?')
    .get(dist) as {active_load_id: string | null};

  const docRow = db
    .prepare('SELECT id FROM documents WHERE list_id = ? AND distributor_id = ?')
    .get(listId, dist) as {id: string} | undefined;

  const rawItems = db
    .prepare(`
      SELECT li.*,
             ce.pdf_name as cat_pdf_name,
             si.custom_name as shop_custom_name,
             si.is_removed as shop_is_removed
      FROM list_items li
      LEFT JOIN catalog_entries ce
        ON ce.load_id = ? AND ce.distributor_id = li.distributor_id AND ce.identity_id = li.identity_id
      LEFT JOIN shop_items si
        ON si.id = li.shop_item_id AND si.distributor_id = li.distributor_id
      WHERE li.list_id = ? AND li.distributor_id = ?
      ORDER BY li.section ASC, li.position ASC, li.rowid ASC
    `)
    .all(distRow.active_load_id ?? '', listId, dist) as Array<{
    id: string;
    list_id: string;
    distributor_id: DistributorId;
    section: ListSection;
    identity_id: string | null;
    shop_item_id: string | null;
    manual_name: string | null;
    fallback_name: string;
    quantity: number;
    position: number;
    currency_tag: CurrencyTag;
    variant: PurchaseVariantKey | null;
    unit_price_bs_cents: number | null;
    unit_price_usd_cents: number | null;
    doc_quantity: number | null;
    doc_unit: string | null;
    has_price: number;
    cat_pdf_name: string | null;
    shop_custom_name: string | null;
    shop_is_removed: number | null;
  }>;

  const purchaseItems: ListItemDTO[] = [];
  const consultationItems: ListItemDTO[] = [];
  let purchaseTotalBsCents = 0;
  let purchaseUsdCount = 0;
  let hasMissingPrice = false;

  for (const r of rawItems) {
    if (r.section === 'purchase') {
      const hasPrice = r.has_price === 1 && r.unit_price_bs_cents !== null;
      if (!hasPrice) hasMissingPrice = true;
      const lineTotal = hasPrice ? calcLineAmountBsCents(r.unit_price_bs_cents!, r.quantity) : null;
      if (r.currency_tag === 'USD') {
        purchaseUsdCount++;
      } else if (lineTotal !== null) {
        purchaseTotalBsCents += lineTotal;
      }
      // §17 Compra siempre usa nombre documental, nunca personalizado
      const displayName = (r.cat_pdf_name || r.fallback_name).toUpperCase();
      purchaseItems.push({
        id: r.id,
        listId: r.list_id,
        distributorId: r.distributor_id,
        section: 'purchase',
        identityId: r.identity_id,
        shopItemId: null,
        displayName,
        isManual: false,
        quantity: r.quantity,
        position: r.position,
        currencyTag: r.currency_tag,
        variant: r.variant,
        hasPrice,
        unitPriceBsCents: hasPrice ? r.unit_price_bs_cents : null,
        unitPriceUsdCents: hasPrice ? r.unit_price_usd_cents : null,
        docQuantity: hasPrice ? r.doc_quantity : null,
        docUnit: hasPrice ? r.doc_unit : null,
        lineTotalBsCents: lineTotal,
      });
    } else {
      // §18 Consulta usa nombre de Mi Tienda mientras exista vínculo; si no, manual/respaldo
      const name =
        r.shop_item_id && r.shop_is_removed === 0 && r.shop_custom_name
          ? r.shop_custom_name.toUpperCase()
          : (r.manual_name || r.fallback_name).toUpperCase();
      consultationItems.push({
        id: r.id,
        listId: r.list_id,
        distributorId: r.distributor_id,
        section: 'consultation',
        identityId: r.identity_id,
        shopItemId: r.shop_item_id,
        displayName: name,
        isManual: r.shop_item_id === null,
        quantity: r.quantity,
        position: r.position,
        currencyTag: 'VES',
        variant: null,
        hasPrice: false,
        unitPriceBsCents: null,
        unitPriceUsdCents: null,
        docQuantity: null,
        docUnit: null,
        lineTotalBsCents: null,
      });
    }
  }

  return {
    id: listRow.id,
    distributorId: listRow.distributor_id,
    name: listRow.name,
    type: listRow.type,
    status: listRow.status,
    version: listRow.version,
    createdAt: listRow.created_at,
    finalizedAt: listRow.finalized_at,
    purchaseLineCount: purchaseItems.length,
    purchaseUsdCount,
    purchaseTotalBsCents,
    consultationLineCount: consultationItems.length,
    hasMissingPrice,
    documentId: docRow?.id ?? null,
    activeCatalogLoadId: distRow.active_load_id,
    purchaseItems,
    consultationItems,
    catalogChangedNotice: listRow.catalog_changed_notice === 1,
  };
}

const gzipAsync = promisify(zlib.gzip);

interface CachedCatalogPayload {
  key: string;
  etag: string;
  rawBuf: Buffer;
  gzipBuf: Buffer;
}

function matchesIfNoneMatch(req: Request, etag: string): boolean {
  const header = req.headers['if-none-match'];
  if (!header) return false;
  const raw = Array.isArray(header) ? header.join(',') : header;
  return raw
    .split(',')
    .map((part) => part.trim())
    .some((tag) => tag === '*' || tag === etag || tag === `W/${etag}`);
}

function setCatalogValidationHeaders(res: Response, etag: string): void {
  res.setHeader('Cache-Control', 'private, no-cache');
  res.setHeader('ETag', etag);
  res.setHeader('Vary', 'Accept-Encoding');
}

function sendCatalogBuffer(req: Request, res: Response, entry: CachedCatalogPayload): void {
  setCatalogValidationHeaders(res, entry.etag);
  if (matchesIfNoneMatch(req, entry.etag)) {
    res.status(304).end();
    return;
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (acceptsGzip(req)) {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Length', String(entry.gzipBuf.length));
    res.end(entry.gzipBuf);
  } else {
    res.setHeader('Content-Length', String(entry.rawBuf.length));
    res.end(entry.rawBuf);
  }
}

export function createBodegaRouter(): Router {
  const router = Router();
  const catalogResponseCache = new Map<DistributorId, CachedCatalogPayload>();
  const catalogInFlight = new Map<string, Promise<CachedCatalogPayload>>();
  router.use('/api/distributors', requireAuth);
  router.use('/api/d', requireAuth);

  // Resumen de ambas distribuidoras
  router.get('/api/distributors', (_req: Request, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare(`
        SELECT d.id, d.name, d.short_name, d.active_load_id, d.state_version,
               l.document_date_iso, l.document_date_display, l.rate_cents, l.product_count
        FROM distributors d
        LEFT JOIN pdf_loads l ON l.id = d.active_load_id AND l.distributor_id = d.id
        ORDER BY CASE WHEN d.id = 'fc' THEN 0 ELSE 1 END
      `)
      .all() as Array<{
      id: DistributorId;
      name: string;
      short_name: string;
      active_load_id: string | null;
      state_version: number;
      document_date_iso: string | null;
      document_date_display: string | null;
      rate_cents: number | null;
      product_count: number | null;
    }>;

    const result: DistributorInfo[] = rows.map((r) => ({
      id: r.id,
      name: r.name,
      shortName: r.short_name,
      activeLoadId: r.active_load_id,
      activeLoadDate: r.id === 'fc' ? r.document_date_iso : null,
      activeLoadDateDisplay: r.id === 'fc' ? r.document_date_display : null,
      activeRateCents: r.rate_cents,
      activeProductCount: r.product_count ?? 0,
      stateVersion: r.state_version,
    }));
    res.json({distributors: result});
  });

  // Middleware de validación de contexto de distribuidora (§3)
  router.param('dist', (_req, res, next, val) => {
    if (val !== 'fc' && val !== 'wye') {
      res.status(400).json({error: 'Distribuidora inválida.'});
      return;
    }
    next();
  });

  // ========================
  // CATÁLOGO Y COMPARACIÓN
  // ========================
  router.get('/api/d/:dist/catalog', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const query = String(req.query.q || '').trim();
    const categoryFilter = String(req.query.category || '').trim().toUpperCase();
    const db = getDb();

    const distRow = db
      .prepare('SELECT active_load_id FROM distributors WHERE id = ?')
      .get(dist) as {active_load_id: string | null};
    if (!distRow.active_load_id) {
      res.json({load: null, items: [], categories: [], totalCount: 0});
      return;
    }

    const activeLoad = db
      .prepare(
        'SELECT id, original_filename, uploaded_at, document_date_iso, document_date_display, rate_cents, product_count, previous_active_load_id FROM pdf_loads WHERE id = ? AND distributor_id = ?'
      )
      .get(distRow.active_load_id, dist) as {
      id: string;
      original_filename: string;
      uploaded_at: string;
      document_date_iso: string | null;
      document_date_display: string | null;
      rate_cents: number;
      product_count: number;
      previous_active_load_id: string | null;
    };

    const isUnfiltered = !query && !categoryFilter;
    let cacheKey: string | null = null;
    let cacheEtag: string | null = null;
    if (isUnfiltered) {
      const fp =
        dist === 'fc'
          ? (db
              .prepare(`
                SELECT
                  (SELECT COUNT(*) || ':' || COALESCE(SUM(version), 0) || ':' || COALESCE(SUM(is_removed), 0) || ':' || COALESCE(MAX(updated_at), '')
                   FROM shop_items WHERE distributor_id = 'fc') AS s,
                  (SELECT COUNT(*) || ':' || COALESCE(SUM(pct_bps), 0) || ':' || COALESCE(SUM(position), 0)
                   FROM shop_fc_tiers WHERE distributor_id = 'fc') AS t
              `)
              .get() as {s: string; t: string})
          : (db
              .prepare(`
                SELECT
                  (SELECT COUNT(*) || ':' || COALESCE(SUM(version), 0) || ':' || COALESCE(SUM(is_removed), 0) || ':' || COALESCE(MAX(updated_at), '')
                   FROM shop_items WHERE distributor_id = 'wye') AS s,
                  (SELECT COUNT(*) || ':' || COALESCE(SUM(version), 0)
                   FROM shop_wye_fields WHERE distributor_id = 'wye') AS t
              `)
              .get() as {s: string; t: string});

      cacheKey = `${dist}|${activeLoad.id}|${activeLoad.previous_active_load_id ?? ''}|${activeLoad.product_count}|${activeLoad.rate_cents}|${fp.s}|${fp.t}`;
      cacheEtag = `"${crypto.createHash('sha1').update(cacheKey).digest('base64url')}"`;

      // Validación inmediata 304 antes de reconstruir o leer caché gzip
      if (matchesIfNoneMatch(req, cacheEtag)) {
        setCatalogValidationHeaders(res, cacheEtag);
        res.status(304).end();
        return;
      }

      const cached = catalogResponseCache.get(dist);
      if (cached && cached.key === cacheKey) {
        sendCatalogBuffer(req, res, cached);
        return;
      }
      const inflight = catalogInFlight.get(cacheKey);
      if (inflight) {
        inflight
          .then((entry) => {
            if (!res.headersSent) sendCatalogBuffer(req, res, entry);
          })
          .catch(() => {
            if (!res.headersSent) res.status(500).json({error: 'Error al construir el catálogo.'});
          });
        return;
      }
    }

    const buildPayload = () => {
      const prevMap = new Map<
        string,
        {
          box_price_bs_cents: number | null;
          retail_bs_cents: number | null;
          price2_bs_cents: number | null;
          price2_qty: number | null;
          price3_bs_cents: number | null;
          price3_qty: number | null;
        }
      >();

      if (activeLoad.previous_active_load_id) {
        const prevRows = db
          .prepare(`
            SELECT identity_id, box_price_bs_cents, retail_bs_cents, price2_bs_cents, price2_qty, price3_bs_cents, price3_qty
            FROM catalog_entries
            WHERE load_id = ? AND distributor_id = ?
          `)
          .all(activeLoad.previous_active_load_id, dist) as Array<{
          identity_id: string;
          box_price_bs_cents: number | null;
          retail_bs_cents: number | null;
          price2_bs_cents: number | null;
          price2_qty: number | null;
          price3_bs_cents: number | null;
          price3_qty: number | null;
        }>;
        for (const p of prevRows) {
          prevMap.set(p.identity_id, p);
        }
      }

      const rows = db
        .prepare(`
          SELECT ce.*, pi.normalized_name,
                 si.id as shop_item_id, si.is_removed as shop_is_removed, si.fc_units as shop_fc_units
          FROM catalog_entries ce
          JOIN product_identities pi ON pi.id = ce.identity_id AND pi.distributor_id = ce.distributor_id
          LEFT JOIN shop_items si ON si.identity_id = ce.identity_id AND si.distributor_id = ce.distributor_id
          WHERE ce.load_id = ? AND ce.distributor_id = ?
          ORDER BY ce.pdf_name ASC
        `)
        .all(activeLoad.id, dist) as Array<{
        identity_id: string;
        normalized_name: string;
        pdf_name: string;
        display_name: string;
        category: string | null;
        discount_bps: number | null;
        box_price_bs_cents: number | null;
        retail_usd_cents: number | null;
        retail_bs_cents: number | null;
        price2_usd_cents: number | null;
        price2_bs_cents: number | null;
        price2_qty: number | null;
        price2_unit: string | null;
        price3_usd_cents: number | null;
        price3_bs_cents: number | null;
        price3_qty: number | null;
        price3_unit: string | null;
        shop_item_id: string | null;
        shop_is_removed: number | null;
        shop_fc_units: number | null;
      }>;

      if (dist === 'fc') {
        const tiersRows = db
          .prepare("SELECT id, shop_item_id, pct_bps FROM shop_fc_tiers WHERE distributor_id = 'fc' ORDER BY position ASC")
          .all() as Array<{id: string; shop_item_id: string; pct_bps: number}>;
        const tiersByShop = new Map<string, Array<{id: string; pctBps: number}>>();
        for (const t of tiersRows) {
          if (!tiersByShop.has(t.shop_item_id)) tiersByShop.set(t.shop_item_id, []);
          tiersByShop.get(t.shop_item_id)!.push({id: t.id, pctBps: t.pct_bps});
        }

        const items: FcCatalogItem[] = [];
        for (const r of rows) {
          if (query && !matchesMultiWordSearch(`${r.pdf_name} ${r.normalized_name}`, query)) continue;
          const prev = prevMap.get(r.identity_id);
          const inShop = r.shop_item_id !== null && r.shop_is_removed === 0;
          items.push({
            distributorId: 'fc',
            identityId: r.identity_id,
            normalizedName: r.normalized_name,
            pdfName: r.pdf_name,
            displayName: r.display_name,
            boxPriceBsCents: r.box_price_bs_cents ?? 0,
            comparison: makeCompare(r.box_price_bs_cents, prev?.box_price_bs_cents ?? null),
            inShop,
            shopItemId: inShop ? r.shop_item_id : null,
            shopUnits: inShop ? r.shop_fc_units : null,
            shopTiers: inShop && r.shop_item_id ? (tiersByShop.get(r.shop_item_id) ?? []) : [],
          });
        }

        return {
          load: {
            id: activeLoad.id,
            originalFilename: activeLoad.original_filename,
            uploadedAt: activeLoad.uploaded_at,
            documentDateIso: activeLoad.document_date_iso,
            documentDateDisplay: activeLoad.document_date_display,
            rateCents: activeLoad.rate_cents,
            productCount: activeLoad.product_count,
            hasPrevious: Boolean(activeLoad.previous_active_load_id),
          },
          categories: [] as string[],
          items,
          totalCount: rows.length,
        };
      }

      const wyeFieldsRows = db
        .prepare("SELECT shop_item_id, variant, units, pct_bps FROM shop_wye_fields WHERE distributor_id = 'wye'")
        .all() as Array<{shop_item_id: string; variant: WyeVariantKey; units: number | null; pct_bps: number}>;
      const fieldsByShop = new Map<string, Partial<Record<WyeVariantKey, {units: number | null; pctBps: number}>>>();
      for (const f of wyeFieldsRows) {
        if (!fieldsByShop.has(f.shop_item_id)) fieldsByShop.set(f.shop_item_id, {});
        fieldsByShop.get(f.shop_item_id)![f.variant] = {units: f.units, pctBps: f.pct_bps};
      }

      const catSet = new Set<string>();
      const items: WyeCatalogItem[] = [];
      for (const r of rows) {
        if (r.category) catSet.add(r.category);
        if (categoryFilter && r.category !== categoryFilter) continue;
        if (query && !matchesMultiWordSearch(`${r.pdf_name} ${r.normalized_name} ${r.category ?? ''}`, query)) {
          continue;
        }
        const prev = prevMap.get(r.identity_id);
        const inShop = r.shop_item_id !== null && r.shop_is_removed === 0;
        const sf = inShop && r.shop_item_id ? fieldsByShop.get(r.shop_item_id) : undefined;
        items.push({
          distributorId: 'wye',
          identityId: r.identity_id,
          normalizedName: r.normalized_name,
          sourceName: r.pdf_name,
          category: r.category ?? 'GENERAL',
          discountBps: r.discount_bps ?? 0,
          retail: {
            usdCents: r.retail_usd_cents ?? 0,
            bsCents: r.retail_bs_cents ?? 0,
            quantity: null,
            sourceUnit: null,
            comparison: makeCompare(r.retail_bs_cents, prev?.retail_bs_cents ?? null),
            shopUnits: sf?.retail?.units ?? null,
            shopPctBps: sf?.retail?.pctBps ?? 0,
          },
          price2: {
            usdCents: r.price2_usd_cents ?? 0,
            bsCents: r.price2_bs_cents ?? 0,
            quantity: r.price2_qty ?? 1,
            sourceUnit: r.price2_unit ?? 'Und.',
            comparison: makeCompare(
              r.price2_bs_cents,
              prev?.price2_bs_cents ?? null,
              r.price2_qty,
              prev?.price2_qty ?? null
            ),
            shopUnits: sf?.price2?.units ?? null,
            shopPctBps: sf?.price2?.pctBps ?? 0,
          },
          price3: {
            usdCents: r.price3_usd_cents ?? 0,
            bsCents: r.price3_bs_cents ?? 0,
            quantity: r.price3_qty ?? 1,
            sourceUnit: r.price3_unit ?? 'Und.',
            comparison: makeCompare(
              r.price3_bs_cents,
              prev?.price3_bs_cents ?? null,
              r.price3_qty,
              prev?.price3_qty ?? null
            ),
            shopUnits: sf?.price3?.units ?? null,
            shopPctBps: sf?.price3?.pctBps ?? 0,
          },
          inShop,
          shopItemId: inShop ? r.shop_item_id : null,
        });
      }

      return {
        load: {
          id: activeLoad.id,
          originalFilename: activeLoad.original_filename,
          uploadedAt: activeLoad.uploaded_at,
          documentDateIso: null,
          documentDateDisplay: null,
          rateCents: activeLoad.rate_cents,
          productCount: activeLoad.product_count,
          hasPrevious: Boolean(activeLoad.previous_active_load_id),
        },
        categories: [...catSet].sort(),
        items,
        totalCount: rows.length,
      };
    };

    if (cacheKey && cacheEtag) {
      const key = cacheKey;
      const etag = cacheEtag;
      const payload = buildPayload();
      const rawBuf = Buffer.from(JSON.stringify(payload), 'utf8');
      const buildPromise = gzipAsync(rawBuf, {level: 6}).then((gzipBuf) => {
        const entry: CachedCatalogPayload = {key, etag, rawBuf, gzipBuf};
        catalogResponseCache.set(dist, entry);
        return entry;
      });
      catalogInFlight.set(key, buildPromise);
      buildPromise
        .then((entry) => {
          if (!res.headersSent) sendCatalogBuffer(req, res, entry);
        })
        .catch(() => {
          if (!res.headersSent) {
            setCatalogValidationHeaders(res, etag);
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(rawBuf);
          }
        })
        .finally(() => {
          if (catalogInFlight.get(key) === buildPromise) {
            catalogInFlight.delete(key);
          }
        });
      return;
    }

    res.json(buildPayload());
  });

  // ========================
  // CARGA PDF E HISTORIAL
  // ========================
  router.get('/api/d/:dist/loads', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    recoverStalePdfJobs();
    const db = getDb();
    const distRow = db
      .prepare('SELECT active_load_id FROM distributors WHERE id = ?')
      .get(dist) as {active_load_id: string | null};
    const rows = db
      .prepare(`
        SELECT id, distributor_id, original_filename, sha256, uploaded_by_email, uploaded_at,
               status, result_message, document_date_iso, document_date_display,
               rate_cents, product_count, confirmation_reason
        FROM pdf_loads
        WHERE distributor_id = ?
        ORDER BY uploaded_at DESC
        LIMIT 100
      `)
      .all(dist) as Array<{
      id: string;
      distributor_id: DistributorId;
      original_filename: string;
      sha256: string;
      uploaded_by_email: string;
      uploaded_at: string;
      status: PdfLoadRecord['status'];
      result_message: string | null;
      document_date_iso: string | null;
      document_date_display: string | null;
      rate_cents: number | null;
      product_count: number;
      confirmation_reason: 'same_date' | 'older_date' | null;
    }>;

    const loads: PdfLoadRecord[] = rows.map((r) => ({
      id: r.id,
      distributorId: r.distributor_id,
      originalFilename: r.original_filename,
      sha256: r.sha256,
      uploadedByEmail: r.uploaded_by_email,
      uploadedAt: r.uploaded_at,
      status: r.status,
      resultMessage: r.result_message,
      documentDateIso: dist === 'fc' ? r.document_date_iso : null,
      documentDateDisplay: dist === 'fc' ? r.document_date_display : null,
      rateCents: r.rate_cents,
      productCount: r.product_count,
      isActive: r.id === distRow.active_load_id,
      confirmationReason: r.confirmation_reason,
    }));

    const activeJob = loads.find((l) => l.status === 'pending') ?? null;
    const awaitingConfirmation = loads.find((l) => l.status === 'awaiting_confirmation') ?? null;
    res.json({loads, activeJob, awaitingConfirmation});
  });

  router.post(
    '/api/d/:dist/loads',
    (req: Request, res: Response, next) => {
      upload.single('pdf')(req, res, (err: unknown) => {
        if (err) {
          const msg =
            err && typeof err === 'object' && 'code' in err && (err as {code?: string}).code === 'LIMIT_FILE_SIZE'
              ? 'El archivo supera el límite máximo de 10 MB.'
              : 'No se pudo recibir el archivo PDF.';
          res.status(400).json({error: msg});
          return;
        }
        next();
      });
    },
    (req: Request, res: Response) => {
      const dist = parseDistributor(req.params.dist)!;
      recoverStalePdfJobs();

      const file = req.file;
      if (!file) {
        res.status(400).json({error: 'Selecciona un archivo PDF.'});
        return;
      }

      const isPdfMime = file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf');
      const sig = file.buffer.slice(0, 5).toString('ascii');
      if (!isPdfMime || sig !== '%PDF-') {
        res.status(400).json({error: 'Solo se permiten archivos PDF válidos.'});
        return;
      }

      const sha = sha256Hex(file.buffer);
      const db = getDb();

      // §9 Verificación rápida previa antes de escribir en disco
      const preDistRow = db
        .prepare('SELECT active_load_id FROM distributors WHERE id = ?')
        .get(dist) as {active_load_id: string | null};
      if (preDistRow.active_load_id) {
        const active = db
          .prepare('SELECT sha256 FROM pdf_loads WHERE id = ? AND distributor_id = ?')
          .get(preDistRow.active_load_id, dist) as {sha256: string} | undefined;
        if (active && active.sha256 === sha) {
          res.json({
            identical: true,
            message: 'Este PDF ya es el catálogo vigente.',
          });
          return;
        }
      }

      const prePending = db
        .prepare("SELECT id FROM pdf_loads WHERE distributor_id = ? AND status = 'pending'")
        .get(dist);
      if (prePending) {
        res.status(409).json({
          error: 'Ya hay una carga en curso para esta distribuidora.',
          code: 'UPLOAD_IN_PROGRESS',
        });
        return;
      }

      const loadId = crypto.randomUUID();
      const storedFilename = `${loadId}.pdf`;
      const safeOriginalName = file.originalname.replace(/[^\w.\- ()áéíóúñÁÉÍÓÚÑ]/g, '_').slice(0, 140) || 'lista.pdf';
      const storedPath = resolvePrivatePdfPath(dist, storedFilename);
      let fileWritten = false;

      try {
        fs.writeFileSync(storedPath, file.buffer, {mode: 0o600});
        fileWritten = true;

        const insertResult = withImmediateTransaction((tx) => {
          const distRow = tx
            .prepare('SELECT active_load_id FROM distributors WHERE id = ?')
            .get(dist) as {active_load_id: string | null};
          if (distRow.active_load_id) {
            const active = tx
              .prepare('SELECT sha256 FROM pdf_loads WHERE id = ? AND distributor_id = ?')
              .get(distRow.active_load_id, dist) as {sha256: string} | undefined;
            if (active && active.sha256 === sha) {
              return {identical: true as const};
            }
          }

          const pending = tx
            .prepare("SELECT id FROM pdf_loads WHERE distributor_id = ? AND status = 'pending'")
            .get(dist);
          if (pending) {
            throw new Error('UPLOAD_IN_PROGRESS');
          }

          tx.prepare(`
            INSERT INTO pdf_loads (
              id, distributor_id, original_filename, stored_filename, sha256,
              uploaded_by_email, uploaded_at, status, result_message
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 'Procesando archivo PDF en el servidor...')
          `).run(loadId, dist, safeOriginalName, storedFilename, sha, req.authUser!.email, new Date().toISOString());

          return {identical: false as const};
        });

        if (insertResult.identical) {
          if (fileWritten) {
            try {
              fs.unlinkSync(storedPath);
            } catch {
              // ignorar error al limpiar temporal idéntico
            }
          }
          res.json({
            identical: true,
            message: 'Este PDF ya es el catálogo vigente.',
          });
          return;
        }
      } catch (err) {
        if (fileWritten) {
          try {
            fs.unlinkSync(storedPath);
          } catch {
            // ignorar error de limpieza si el archivo ya no existe
          }
        }
        const msg = err instanceof Error ? err.message : '';
        const code = err && typeof err === 'object' && 'code' in err ? String((err as {code: string}).code) : '';
        if (msg === 'UPLOAD_IN_PROGRESS' || code.includes('CONSTRAINT')) {
          res.status(409).json({
            error: 'Ya hay una carga en curso para esta distribuidora.',
            code: 'UPLOAD_IN_PROGRESS',
          });
          return;
        }
        res.status(500).json({error: 'Error al guardar el archivo PDF.'});
        return;
      }

      kickPdfWorker();
      res.status(202).json({
        loadId,
        status: 'pending',
        message: 'Archivo recibido. Procesando catálogo...',
      });
    }
  );

  router.get('/api/d/:dist/loads/:loadId', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const loadId = getParamStr(req.params.loadId);
    const db = getDb();
    const row = db
      .prepare(`
        SELECT id, distributor_id, original_filename, sha256, uploaded_by_email, uploaded_at,
               status, result_message, document_date_iso, document_date_display,
               rate_cents, product_count, confirmation_reason
        FROM pdf_loads
        WHERE id = ? AND distributor_id = ?
      `)
      .get(loadId, dist) as
      | {
          id: string;
          distributor_id: DistributorId;
          original_filename: string;
          sha256: string;
          uploaded_by_email: string;
          uploaded_at: string;
          status: PdfLoadRecord['status'];
          result_message: string | null;
          document_date_iso: string | null;
          document_date_display: string | null;
          rate_cents: number | null;
          product_count: number;
          confirmation_reason: 'same_date' | 'older_date' | null;
        }
      | undefined;

    if (!row) {
      res.status(404).json({error: 'Carga no encontrada.'});
      return;
    }

    const distRow = db
      .prepare('SELECT active_load_id FROM distributors WHERE id = ?')
      .get(dist) as {active_load_id: string | null};

    res.json({
      load: {
        id: row.id,
        distributorId: row.distributor_id,
        originalFilename: row.original_filename,
        sha256: row.sha256,
        uploadedByEmail: row.uploaded_by_email,
        uploadedAt: row.uploaded_at,
        status: row.status,
        resultMessage: row.result_message,
        documentDateIso: dist === 'fc' ? row.document_date_iso : null,
        documentDateDisplay: dist === 'fc' ? row.document_date_display : null,
        rateCents: row.rate_cents,
        productCount: row.product_count,
        isActive: row.id === distRow.active_load_id,
        confirmationReason: row.confirmation_reason,
      },
    });
  });

  router.post('/api/d/:dist/loads/:loadId/confirm', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const loadId = getParamStr(req.params.loadId);
    const accept = Boolean(req.body?.accept);
    try {
      const out = confirmPendingReplacement({loadId, distributorId: dist, accept});
      res.json(out);
    } catch (err) {
      const m = err instanceof Error ? err.message : '';
      if (m === 'NOT_FOUND') {
        res.status(404).json({error: 'Carga PDF no encontrada.'});
      } else if (m === 'ALREADY_HANDLED') {
        res.status(409).json({
          error: 'Esta confirmación ya fue procesada o sustituida por una carga más reciente.',
          code: 'ALREADY_HANDLED',
        });
      } else if (m === 'MISSING_PAYLOAD') {
        res.status(400).json({error: 'No se encontraron los datos validados del PDF para confirmar.'});
      } else {
        res.status(400).json({error: 'Error confirmando la carga.'});
      }
    }
  });

  // Descarga privada autenticada del PDF original (§3 y §13)
  router.get('/api/d/:dist/loads/:loadId/file', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const loadId = getParamStr(req.params.loadId);
    const db = getDb();
    const row = db
      .prepare('SELECT original_filename, stored_filename FROM pdf_loads WHERE id = ? AND distributor_id = ?')
      .get(loadId, dist) as {original_filename: string; stored_filename: string} | undefined;
    if (!row) {
      res.status(404).json({error: 'Archivo PDF no encontrado.'});
      return;
    }
    const filePath = resolvePrivatePdfPath(dist, row.stored_filename);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({error: 'El archivo original no está disponible.'});
      return;
    }
    const safeName = row.original_filename.replace(/[\r\n"\\/]/g, '_').replace(/[^\x20-\x7E]/g, '_').slice(0, 120) || 'catalogo.pdf';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.sendFile(filePath);
  });

  // ========================
  // MI TIENDA (§14)
  // ========================
  function loadShopItems(dist: DistributorId, query = '', onlyItemId?: string): ShopItemDTO[] {
    const db = getDb();
    const distRow = db
      .prepare('SELECT active_load_id FROM distributors WHERE id = ?')
      .get(dist) as {active_load_id: string | null};

    const sql = onlyItemId
      ? `
        SELECT si.*, pi.normalized_name,
               ce.pdf_name as cat_pdf_name, ce.category as cat_category, ce.discount_bps as cat_discount_bps,
               ce.box_price_bs_cents,
               ce.retail_usd_cents, ce.retail_bs_cents,
               ce.price2_usd_cents, ce.price2_bs_cents, ce.price2_qty, ce.price2_unit,
               ce.price3_usd_cents, ce.price3_bs_cents, ce.price3_qty, ce.price3_unit
        FROM shop_items si
        JOIN product_identities pi ON pi.id = si.identity_id AND pi.distributor_id = si.distributor_id
        LEFT JOIN catalog_entries ce
          ON ce.load_id = ? AND ce.distributor_id = si.distributor_id AND ce.identity_id = si.identity_id
        WHERE si.distributor_id = ? AND si.is_removed = 0 AND si.id = ?
        ORDER BY si.position ASC, si.updated_at ASC
      `
      : `
        SELECT si.*, pi.normalized_name,
               ce.pdf_name as cat_pdf_name, ce.category as cat_category, ce.discount_bps as cat_discount_bps,
               ce.box_price_bs_cents,
               ce.retail_usd_cents, ce.retail_bs_cents,
               ce.price2_usd_cents, ce.price2_bs_cents, ce.price2_qty, ce.price2_unit,
               ce.price3_usd_cents, ce.price3_bs_cents, ce.price3_qty, ce.price3_unit
        FROM shop_items si
        JOIN product_identities pi ON pi.id = si.identity_id AND pi.distributor_id = si.distributor_id
        LEFT JOIN catalog_entries ce
          ON ce.load_id = ? AND ce.distributor_id = si.distributor_id AND ce.identity_id = si.identity_id
        WHERE si.distributor_id = ? AND si.is_removed = 0
        ORDER BY si.position ASC, si.updated_at ASC
      `;

    const rows = (
      onlyItemId
        ? db.prepare(sql).all(distRow.active_load_id ?? '', dist, onlyItemId)
        : db.prepare(sql).all(distRow.active_load_id ?? '', dist)
    ) as Array<{
      id: string;
      distributor_id: DistributorId;
      identity_id: string;
      normalized_name: string;
      custom_name: string;
      last_known_name: string;
      position: number;
      fc_units: number | null;
      version: number;
      cat_pdf_name: string | null;
      cat_category: string | null;
      cat_discount_bps: number | null;
      box_price_bs_cents: number | null;
      retail_usd_cents: number | null;
      retail_bs_cents: number | null;
      price2_usd_cents: number | null;
      price2_bs_cents: number | null;
      price2_qty: number | null;
      price2_unit: string | null;
      price3_usd_cents: number | null;
      price3_bs_cents: number | null;
      price3_qty: number | null;
      price3_unit: string | null;
    }>;

    const fcTiersMap = new Map<string, Array<{id: string; pctBps: number; position: number}>>();
    const wyeFieldsMap = new Map<string, Record<WyeVariantKey, {units: number | null; pctBps: number; version: number}>>();

    if (dist === 'fc') {
      const tiers = (
        onlyItemId
          ? db
              .prepare("SELECT id, shop_item_id, pct_bps, position FROM shop_fc_tiers WHERE distributor_id = 'fc' AND shop_item_id = ? ORDER BY position ASC")
              .all(onlyItemId)
          : db
              .prepare("SELECT id, shop_item_id, pct_bps, position FROM shop_fc_tiers WHERE distributor_id = 'fc' ORDER BY position ASC")
              .all()
      ) as Array<{id: string; shop_item_id: string; pct_bps: number; position: number}>;
      for (const t of tiers) {
        if (!fcTiersMap.has(t.shop_item_id)) fcTiersMap.set(t.shop_item_id, []);
        fcTiersMap.get(t.shop_item_id)!.push({id: t.id, pctBps: t.pct_bps, position: t.position});
      }
    } else {
      const fields = (
        onlyItemId
          ? db
              .prepare("SELECT shop_item_id, variant, units, pct_bps, version FROM shop_wye_fields WHERE distributor_id = 'wye' AND shop_item_id = ?")
              .all(onlyItemId)
          : db
              .prepare("SELECT shop_item_id, variant, units, pct_bps, version FROM shop_wye_fields WHERE distributor_id = 'wye'")
              .all()
      ) as Array<{shop_item_id: string; variant: WyeVariantKey; units: number | null; pct_bps: number; version: number}>;
      for (const f of fields) {
        if (!wyeFieldsMap.has(f.shop_item_id)) {
          wyeFieldsMap.set(f.shop_item_id, {
            retail: {units: null, pctBps: 0, version: 1},
            price2: {units: null, pctBps: 0, version: 1},
            price3: {units: null, pctBps: 0, version: 1},
          });
        }
        wyeFieldsMap.get(f.shop_item_id)![f.variant] = {units: f.units, pctBps: f.pct_bps, version: f.version};
      }
    }

    const items: ShopItemDTO[] = [];
    for (const r of rows) {
      const searchTarget = `${r.custom_name} ${r.cat_pdf_name ?? ''} ${r.last_known_name} ${r.normalized_name}`;
      if (query && !matchesMultiWordSearch(searchTarget, query)) continue;

      const hasPrice = r.cat_pdf_name !== null;
      if (dist === 'fc') {
        items.push({
          id: r.id,
          distributorId: 'fc',
          identityId: r.identity_id,
          normalizedName: r.normalized_name,
          customName: r.custom_name,
          documentName: r.cat_pdf_name,
          lastKnownName: r.last_known_name,
          position: r.position,
          version: r.version,
          hasPrice,
          fcUnits: r.fc_units,
          fcBoxPriceBsCents: r.box_price_bs_cents,
          fcTiers: fcTiersMap.get(r.id) ?? [],
          wyeCategory: null,
          wyeDiscountBps: null,
          wyeVariants: null,
        });
      } else {
        const wf = wyeFieldsMap.get(r.id) ?? {
          retail: {units: null, pctBps: 0, version: 1},
          price2: {units: null, pctBps: 0, version: 1},
          price3: {units: null, pctBps: 0, version: 1},
        };
        items.push({
          id: r.id,
          distributorId: 'wye',
          identityId: r.identity_id,
          normalizedName: r.normalized_name,
          customName: r.custom_name,
          documentName: r.cat_pdf_name,
          lastKnownName: r.last_known_name,
          position: r.position,
          version: r.version,
          hasPrice,
          fcUnits: null,
          fcBoxPriceBsCents: null,
          fcTiers: [],
          wyeCategory: r.cat_category,
          wyeDiscountBps: r.cat_discount_bps,
          wyeVariants: {
            retail: {
              usdCents: r.retail_usd_cents,
              bsCents: r.retail_bs_cents,
              docQuantity: null,
              docUnit: null,
              units: wf.retail.units,
              pctBps: wf.retail.pctBps,
              version: wf.retail.version,
            },
            price2: {
              usdCents: r.price2_usd_cents,
              bsCents: r.price2_bs_cents,
              docQuantity: r.price2_qty,
              docUnit: r.price2_unit,
              units: wf.price2.units,
              pctBps: wf.price2.pctBps,
              version: wf.price2.version,
            },
            price3: {
              usdCents: r.price3_usd_cents,
              bsCents: r.price3_bs_cents,
              docQuantity: r.price3_qty,
              docUnit: r.price3_unit,
              units: wf.price3.units,
              pctBps: wf.price3.pctBps,
              version: wf.price3.version,
            },
          },
        });
      }
    }

    return items;
  }

  router.get('/api/d/:dist/shop', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const query = String(req.query.q || '').trim();
    res.json({items: loadShopItems(dist, query)});
  });

  router.get('/api/d/:dist/shop/:id', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const itemId = getParamStr(req.params.id);
    const [item] = loadShopItems(dist, '', itemId);
    if (!item) {
      res.status(404).json({error: 'Producto no encontrado en Mi Tienda.'});
      return;
    }
    res.json({item});
  });

  // Agregar a Mi Tienda (o reactivar recuperando configuración previa §14.4)
  router.post('/api/d/:dist/shop', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const identityId = String(req.body?.identityId || '').trim();
    if (!identityId) {
      res.status(400).json({error: 'Producto inválido.'});
      return;
    }

    try {
      const result = withImmediateTransaction((db) => {
        const distRow = db
          .prepare('SELECT active_load_id FROM distributors WHERE id = ?')
          .get(dist) as {active_load_id: string | null};
        const catEntry = db
          .prepare('SELECT pdf_name FROM catalog_entries WHERE load_id = ? AND distributor_id = ? AND identity_id = ?')
          .get(distRow.active_load_id ?? '', dist, identityId) as {pdf_name: string} | undefined;
        if (!catEntry) {
          throw new Error('NOT_IN_CATALOG');
        }

        const existing = db
          .prepare('SELECT id, is_removed FROM shop_items WHERE distributor_id = ? AND identity_id = ?')
          .get(dist, identityId) as {id: string; is_removed: number} | undefined;

        const nowIso = new Date().toISOString();
        const maxPosRow = db
          .prepare('SELECT COALESCE(MAX(position), -1) as m FROM shop_items WHERE distributor_id = ? AND is_removed = 0')
          .get(dist) as {m: number};

        if (existing) {
          if (existing.is_removed === 0) {
            return {id: existing.id, restored: false, alreadyExists: true};
          }
          // Reactivar preservando configuración histórica (§14.4)
          db.prepare(
            'UPDATE shop_items SET is_removed = 0, last_known_name = ?, position = ?, version = version + 1, updated_at = ? WHERE id = ? AND distributor_id = ?'
          ).run(catEntry.pdf_name, maxPosRow.m + 1, nowIso, existing.id, dist);
          return {id: existing.id, restored: true, alreadyExists: false};
        }

        const newId = crypto.randomUUID();
        const upperDoc = toUpperClean(catEntry.pdf_name);
        db.prepare(`
          INSERT INTO shop_items (
            id, distributor_id, identity_id, custom_name, last_known_name, position, is_removed, fc_units, version, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 0, NULL, 1, ?)
        `).run(newId, dist, identityId, upperDoc, upperDoc, maxPosRow.m + 1, nowIso);

        if (dist === 'fc') {
          db.prepare(
            "INSERT INTO shop_fc_tiers (id, shop_item_id, distributor_id, pct_bps, position) VALUES (?, ?, 'fc', 0, 0)"
          ).run(crypto.randomUUID(), newId);
        } else {
          const ins = db.prepare(
            "INSERT INTO shop_wye_fields (shop_item_id, distributor_id, variant, units, pct_bps) VALUES (?, 'wye', ?, NULL, 0)"
          );
          ins.run(newId, 'retail');
          ins.run(newId, 'price2');
          ins.run(newId, 'price3');
        }

        return {id: newId, restored: false, alreadyExists: false};
      });

      res.status(201).json(result);
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_IN_CATALOG') {
        res.status(404).json({error: 'El producto no está en el catálogo vigente.'});
        return;
      }
      res.status(500).json({error: 'No se pudo agregar el producto a Mi Tienda.'});
    }
  });

  // Editar nombre personalizado, unidades o porcentajes (sin precio manual)
  // En W&E, guardar una sola variante (wyeField sin customName/wyeFields) usa versión por variante para permitir edición paralela sin sobrescribir.
  router.patch('/api/d/:dist/shop/:id', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const itemId = getParamStr(req.params.id);
    const expectedVersion =
      req.body?.version !== undefined && req.body?.version !== null ? Number(req.body.version) : null;
    const isSingleWyeVariantEdit =
      dist === 'wye' &&
      req.body?.wyeField !== undefined &&
      req.body?.customName === undefined &&
      !Array.isArray(req.body?.wyeFields);

    try {
      const updated = withImmediateTransaction((db) => {
        const current = db
          .prepare('SELECT * FROM shop_items WHERE id = ? AND distributor_id = ? AND is_removed = 0')
          .get(itemId, dist) as
          | {
              id: string;
              identity_id: string;
              custom_name: string;
              last_known_name: string;
              fc_units: number | null;
              version: number;
            }
          | undefined;
        if (!current) throw new Error('NOT_FOUND');

        if (!isSingleWyeVariantEdit && expectedVersion !== null && current.version !== expectedVersion) {
          throw new Error('CONFLICT');
        }

        let newCustomName = current.custom_name;
        if (req.body?.customName !== undefined) {
          const cleaned = toUpperClean(String(req.body.customName));
          if (!cleaned || cleaned.length > 200) {
            throw new Error('El nombre personalizado debe tener entre 1 y 200 caracteres.');
          }
          newCustomName = cleaned;
        }

        let newFcUnits = current.fc_units;
        if (dist === 'fc' && req.body?.fcUnits !== undefined) {
          if (req.body.fcUnits === null || req.body.fcUnits === '') {
            newFcUnits = null;
          } else {
            const u = validatePositiveInt(req.body.fcUnits);
            if (u === null) {
              throw new Error('Las unidades deben ser un número entero positivo.');
            }
            newFcUnits = u;
          }
        }

        // W&E: actualizar una variante específica (wyeField) o múltiples variantes en bloque atómico (wyeFields)
        if (dist === 'wye') {
          const incomingFields: Array<{variant: string; units?: unknown; pctValue?: string; version?: unknown}> = [];
          if (Array.isArray(req.body?.wyeFields)) {
            incomingFields.push(
              ...(req.body.wyeFields as Array<{variant: string; units?: unknown; pctValue?: string; version?: unknown}>)
            );
          } else if (req.body?.wyeField) {
            incomingFields.push(
              req.body.wyeField as {variant: string; units?: unknown; pctValue?: string; version?: unknown}
            );
          }

          for (const wf of incomingFields) {
            if (wf.variant !== 'retail' && wf.variant !== 'price2' && wf.variant !== 'price3') {
              throw new Error('Variante W&E inválida.');
            }
            const curField = db
              .prepare(
                "SELECT units, pct_bps, version FROM shop_wye_fields WHERE shop_item_id = ? AND distributor_id = 'wye' AND variant = ?"
              )
              .get(itemId, wf.variant) as {units: number | null; pct_bps: number; version: number} | undefined;

            const currentVariantVersion = curField?.version ?? 1;
            const rawExpectedVariantVer = wf.version ?? req.body?.variantVersion;
            if (isSingleWyeVariantEdit && rawExpectedVariantVer !== undefined && rawExpectedVariantVer !== null) {
              const expectedVarVer = Number(rawExpectedVariantVer);
              if (currentVariantVersion !== expectedVarVer) {
                throw new Error('VARIANT_CONFLICT');
              }
            }

            let nextUnits = curField?.units ?? null;
            let nextPct = curField?.pct_bps ?? 0;

            if (wf.units !== undefined) {
              if (wf.units === null || wf.units === '') {
                nextUnits = null;
              } else {
                const u = validatePositiveInt(wf.units);
                if (u === null) throw new Error('Las unidades deben ser un número entero positivo.');
                nextUnits = u;
              }
            }
            if (wf.pctValue !== undefined) {
              const parsed = parsePercentToBps(String(wf.pctValue));
              if (!parsed.ok) throw new Error(parsed.error);
              nextPct = parsed.bps;
            }

            db.prepare(
              `INSERT INTO shop_wye_fields (shop_item_id, distributor_id, variant, units, pct_bps, version)
               VALUES (?, 'wye', ?, ?, ?, 2)
               ON CONFLICT(shop_item_id, variant)
               DO UPDATE SET units = excluded.units, pct_bps = excluded.pct_bps, version = shop_wye_fields.version + 1`
            ).run(itemId, wf.variant, nextUnits, nextPct);
          }
        }

        const nowIso = new Date().toISOString();
        db.prepare(
          'UPDATE shop_items SET custom_name = ?, fc_units = ?, version = version + 1, updated_at = ? WHERE id = ? AND distributor_id = ?'
        ).run(newCustomName, dist === 'fc' ? newFcUnits : null, nowIso, itemId, dist);

        // Si cambió el nombre, actualizar respaldo en consultas abiertas vinculadas (§14.4)
        if (newCustomName !== current.custom_name) {
          db.prepare(`
            UPDATE list_items
            SET fallback_name = ?
            WHERE distributor_id = ? AND section = 'consultation' AND shop_item_id = ?
              AND list_id IN (SELECT id FROM lists WHERE distributor_id = ? AND status = 'open')
          `).run(newCustomName, dist, itemId, dist);
        }

        // FC: actualizar porcentajes independientes si vienen en el cuerpo
        if (dist === 'fc' && Array.isArray(req.body?.fcTiers)) {
          const incoming = req.body.fcTiers as Array<{id?: string; pctValue: string}>;
          if (incoming.length === 0) {
            throw new Error('Debe existir al menos un porcentaje.');
          }
          db.prepare("DELETE FROM shop_fc_tiers WHERE shop_item_id = ? AND distributor_id = 'fc'").run(itemId);
          const ins = db.prepare(
            "INSERT INTO shop_fc_tiers (id, shop_item_id, distributor_id, pct_bps, position) VALUES (?, ?, 'fc', ?, ?)"
          );
          incoming.forEach((tier, idx) => {
            const parsed = parsePercentToBps(String(tier.pctValue ?? '0'));
            if (!parsed.ok) throw new Error(parsed.error);
            ins.run(tier.id || crypto.randomUUID(), itemId, parsed.bps, idx);
          });
        }

        return {ok: true, version: current.version + 1};
      });
      const [item] = loadShopItems(dist, '', itemId);
      res.json({...updated, item});
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_FOUND') {
        res.status(404).json({error: 'Este producto ya fue retirado de Mi Tienda.', code: 'NOT_FOUND'});
        return;
      }
      if (err instanceof Error && err.message === 'VARIANT_CONFLICT') {
        const [item] = loadShopItems(dist, '', itemId);
        res.status(409).json({
          error: 'Otro usuario modificó esta variante. Se cargaron los datos más recientes.',
          code: 'VERSION_CONFLICT',
          item,
        });
        return;
      }
      if (err instanceof Error && err.message === 'CONFLICT') {
        const [item] = loadShopItems(dist, '', itemId);
        res.status(409).json({
          error: 'Otro usuario modificó este producto. Se cargaron los datos más recientes.',
          code: 'VERSION_CONFLICT',
          item,
        });
        return;
      }
      res.status(400).json({error: err instanceof Error ? err.message : 'No se pudo actualizar.'});
    }
  });

  // Restablecimiento por campo individual (§14.3, sin "Restablecer todo") con control de versión
  router.post('/api/d/:dist/shop/:id/reset', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const itemId = getParamStr(req.params.id);
    const field = String(req.body?.field || '');
    const variant = req.body?.variant as WyeVariantKey | undefined;
    const tierId = req.body?.tierId as string | undefined;
    const expectedVersion =
      req.body?.version !== undefined && req.body?.version !== null ? Number(req.body.version) : null;
    const expectedVariantVersion =
      req.body?.variantVersion !== undefined && req.body?.variantVersion !== null
        ? Number(req.body.variantVersion)
        : null;

    try {
      withImmediateTransaction((db) => {
        const current = db
          .prepare('SELECT id, last_known_name, identity_id, version FROM shop_items WHERE id = ? AND distributor_id = ? AND is_removed = 0')
          .get(itemId, dist) as {id: string; last_known_name: string; identity_id: string; version: number} | undefined;
        if (!current) throw new Error('NOT_FOUND');

        const isWyeVariantReset =
          dist === 'wye' &&
          field !== 'name' &&
          (variant === 'retail' || variant === 'price2' || variant === 'price3');

        if (!isWyeVariantReset && expectedVersion !== null && current.version !== expectedVersion) {
          throw new Error('CONFLICT');
        }

        const nowIso = new Date().toISOString();
        if (field === 'name') {
          const distRow = db.prepare('SELECT active_load_id FROM distributors WHERE id = ?').get(dist) as {active_load_id: string | null};
          const cat = db
            .prepare('SELECT pdf_name FROM catalog_entries WHERE load_id = ? AND distributor_id = ? AND identity_id = ?')
            .get(distRow.active_load_id ?? '', dist, current.identity_id) as {pdf_name: string} | undefined;
          const docName = toUpperClean(cat?.pdf_name || current.last_known_name);
          db.prepare('UPDATE shop_items SET custom_name = ?, version = version + 1, updated_at = ? WHERE id = ? AND distributor_id = ?').run(
            docName,
            nowIso,
            itemId,
            dist
          );
          db.prepare(`
            UPDATE list_items SET fallback_name = ?
            WHERE distributor_id = ? AND section = 'consultation' AND shop_item_id = ?
              AND list_id IN (SELECT id FROM lists WHERE distributor_id = ? AND status = 'open')
          `).run(docName, dist, itemId, dist);
        } else if (field === 'units' && dist === 'fc') {
          db.prepare("UPDATE shop_items SET fc_units = NULL, version = version + 1, updated_at = ? WHERE id = ? AND distributor_id = 'fc'").run(
            nowIso,
            itemId
          );
        } else if (field === 'percent' && dist === 'fc' && tierId) {
          const upd = db
            .prepare("UPDATE shop_fc_tiers SET pct_bps = 0 WHERE id = ? AND shop_item_id = ? AND distributor_id = 'fc'")
            .run(tierId, itemId);
          if (upd.changes === 0) throw new Error('CONFLICT');
          db.prepare("UPDATE shop_items SET version = version + 1, updated_at = ? WHERE id = ? AND distributor_id = 'fc'").run(
            nowIso,
            itemId
          );
        } else if (isWyeVariantReset && variant) {
          const curField = db
            .prepare("SELECT version FROM shop_wye_fields WHERE shop_item_id = ? AND distributor_id = 'wye' AND variant = ?")
            .get(itemId, variant) as {version: number} | undefined;
          const curVarVer = curField?.version ?? 1;
          if (expectedVariantVersion !== null && curVarVer !== expectedVariantVersion) {
            throw new Error('VARIANT_CONFLICT');
          }
          if (field === 'units') {
            db.prepare(
              "UPDATE shop_wye_fields SET units = NULL, version = version + 1 WHERE shop_item_id = ? AND distributor_id = 'wye' AND variant = ?"
            ).run(itemId, variant);
          } else if (field === 'percent') {
            db.prepare(
              "UPDATE shop_wye_fields SET pct_bps = 0, version = version + 1 WHERE shop_item_id = ? AND distributor_id = 'wye' AND variant = ?"
            ).run(itemId, variant);
          } else {
            throw new Error('Campo de restablecimiento inválido.');
          }
          db.prepare("UPDATE shop_items SET version = version + 1, updated_at = ? WHERE id = ? AND distributor_id = 'wye'").run(
            nowIso,
            itemId
          );
        } else {
          throw new Error('Campo de restablecimiento inválido.');
        }
      });
      const [item] = loadShopItems(dist, '', itemId);
      res.json({ok: true, item});
    } catch (err) {
      const m = err instanceof Error ? err.message : '';
      if (m === 'NOT_FOUND') {
        res.status(404).json({error: 'Este producto ya fue retirado de Mi Tienda.', code: 'NOT_FOUND'});
        return;
      }
      if (m === 'VARIANT_CONFLICT' || m === 'CONFLICT') {
        const [item] = loadShopItems(dist, '', itemId);
        res.status(409).json({
          error:
            m === 'VARIANT_CONFLICT'
              ? 'Otro usuario modificó esta variante. Se cargaron los datos más recientes.'
              : 'Otro usuario modificó este producto. Se cargaron los datos más recientes.',
          code: 'VERSION_CONFLICT',
          item,
        });
        return;
      }
      res.status(400).json({error: m || 'No se pudo restablecer.'});
    }
  });

  // Reordenamiento atómico de Mi Tienda (§14.1) verificando el conjunto exacto de productos activos
  router.put('/api/d/:dist/shop/reorder', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const orderedIds = Array.isArray(req.body?.orderedIds)
      ? (req.body.orderedIds as unknown[]).map((v) => String(v))
      : null;
    if (!orderedIds || orderedIds.length === 0 || new Set(orderedIds).size !== orderedIds.length) {
      res.status(400).json({error: 'Lista de orden inválida.'});
      return;
    }
    try {
      withImmediateTransaction((db) => {
        const activeRows = db
          .prepare('SELECT id FROM shop_items WHERE distributor_id = ? AND is_removed = 0')
          .all(dist) as Array<{id: string}>;
        const activeSet = new Set(activeRows.map((r) => r.id));
        if (activeSet.size !== orderedIds.length || orderedIds.some((id) => !activeSet.has(id))) {
          throw new Error('REORDER_CONFLICT');
        }
        const upd = db.prepare('UPDATE shop_items SET position = ? WHERE id = ? AND distributor_id = ? AND is_removed = 0');
        orderedIds.forEach((id, idx) => upd.run(idx, id, dist));
      });
      res.json({ok: true});
    } catch (err) {
      if (err instanceof Error && err.message === 'REORDER_CONFLICT') {
        res.status(409).json({
          error: 'Mi Tienda cambió en otra sesión. Se actualizó la lista para que reordenes sobre los productos vigentes.',
          code: 'REORDER_CONFLICT',
          items: loadShopItems(dist),
        });
        return;
      }
      res.status(500).json({error: 'No se pudo guardar el nuevo orden.'});
    }
  });

  // Retirar de Mi Tienda conservando configuración histórica (§14.4)
  router.delete('/api/d/:dist/shop/:id', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const itemId = getParamStr(req.params.id);
    const outcome = withImmediateTransaction((db) => {
      const current = db
        .prepare('SELECT custom_name, is_removed FROM shop_items WHERE id = ? AND distributor_id = ?')
        .get(itemId, dist) as {custom_name: string; is_removed: number} | undefined;
      if (!current || current.is_removed === 1) return {alreadyRemoved: true};
      // Conservar último nombre conocido en consultas abiertas antes de marcar retirado
      db.prepare(`
        UPDATE list_items SET fallback_name = ?
        WHERE distributor_id = ? AND section = 'consultation' AND shop_item_id = ?
          AND list_id IN (SELECT id FROM lists WHERE distributor_id = ? AND status = 'open')
      `).run(current.custom_name, dist, itemId, dist);
      db.prepare('UPDATE shop_items SET is_removed = 1, version = version + 1, updated_at = ? WHERE id = ? AND distributor_id = ?').run(
        new Date().toISOString(),
        itemId,
        dist
      );
      return {alreadyRemoved: false};
    });
    res.json({ok: true, ...outcome});
  });

  // ========================
  // LISTAS: COMPRA, CONSULTA Y VINCULADAS (§16 - §21)
  // ========================
  router.get('/api/d/:dist/lists', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const db = getDb();
    const listIds = db
      .prepare('SELECT id FROM lists WHERE distributor_id = ? ORDER BY CASE WHEN status = \'open\' THEN 0 ELSE 1 END, COALESCE(finalized_at, created_at) DESC')
      .all(dist) as Array<{id: string}>;

    const lists: ListSummaryDTO[] = [];
    for (const row of listIds) {
      const detail = computeListDetail(dist, row.id);
      if (!detail) continue;
      lists.push({
        id: detail.id,
        distributorId: detail.distributorId,
        name: detail.name,
        type: detail.type,
        status: detail.status,
        version: detail.version,
        createdAt: detail.createdAt,
        finalizedAt: detail.finalizedAt,
        purchaseLineCount: detail.purchaseLineCount,
        purchaseUsdCount: detail.purchaseUsdCount,
        purchaseTotalBsCents: detail.purchaseTotalBsCents,
        consultationLineCount: detail.consultationLineCount,
        hasMissingPrice: detail.hasMissingPrice,
        documentId: detail.documentId,
      });
    }
    res.json({lists});
  });

  router.post('/api/d/:dist/lists', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const type = req.body?.type;
    if (type !== 'purchase' && type !== 'consultation') {
      res.status(400).json({error: 'Tipo de lista inválido.'});
      return;
    }
    const todayStr = getCaracasDateString();
    const defaultName = type === 'purchase' ? `Compra del ${todayStr}` : `Consulta del ${todayStr}`;
    const rawName = req.body?.name !== undefined ? String(req.body.name).trim().replace(/\s+/g, ' ') : defaultName;
    if (!rawName || rawName.length > 100) {
      res.status(400).json({error: 'El nombre de la lista debe tener entre 1 y 100 caracteres.'});
      return;
    }

    const db = getDb();
    const distRow = db
      .prepare('SELECT active_load_id FROM distributors WHERE id = ?')
      .get(dist) as {active_load_id: string | null};
    const id = crypto.randomUUID();
    db.prepare(`
      INSERT INTO lists (id, distributor_id, name, type, status, version, last_synced_load_id, created_at)
      VALUES (?, ?, ?, ?, 'open', 1, ?, ?)
    `).run(id, dist, rawName, type, distRow.active_load_id, new Date().toISOString());

    res.status(201).json({list: computeListDetail(dist, id)});
  });

  router.get('/api/d/:dist/lists/:listId', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const listId = getParamStr(req.params.listId);
    const detail = computeListDetail(dist, listId);
    if (!detail) {
      res.status(404).json({error: 'Lista no encontrada.'});
      return;
    }
    res.json({list: detail});
  });

  router.patch('/api/d/:dist/lists/:listId', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const listId = getParamStr(req.params.listId);
    const name = String(req.body?.name ?? '').trim().replace(/\s+/g, ' ');
    const dismissNotice = Boolean(req.body?.dismissCatalogNotice);
    const expectedVersion = req.body?.version !== undefined ? Number(req.body.version) : null;

    try {
      withImmediateTransaction((db) => {
        const list = db
          .prepare('SELECT status, version FROM lists WHERE id = ? AND distributor_id = ?')
          .get(listId, dist) as {status: string; version: number} | undefined;
        if (!list) throw new Error('NOT_FOUND');
        if (list.status === 'finalized') throw new Error('FINALIZED');
        if (expectedVersion !== null && list.version !== expectedVersion && !dismissNotice) {
          throw new Error('CONFLICT');
        }
        if (dismissNotice) {
          db.prepare('UPDATE lists SET catalog_changed_notice = 0 WHERE id = ? AND distributor_id = ?').run(listId, dist);
          return;
        }
        if (!name || name.length > 100) {
          throw new Error('El nombre de la lista debe tener entre 1 y 100 caracteres.');
        }
        db.prepare('UPDATE lists SET name = ?, version = version + 1 WHERE id = ? AND distributor_id = ?').run(
          name,
          listId,
          dist
        );
      });
      res.json({list: computeListDetail(dist, listId)});
    } catch (err) {
      const m = err instanceof Error ? err.message : '';
      if (m === 'NOT_FOUND') res.status(404).json({error: 'La lista no existe o fue eliminada.', code: 'LIST_NOT_FOUND'});
      else if (m === 'FINALIZED') {
        res.status(409).json({
          error: 'Esta lista ya fue finalizada en otra sesión.',
          code: 'LIST_FINALIZED',
          list: computeListDetail(dist, listId),
        });
      } else if (m === 'CONFLICT') {
        res.status(409).json({
          error: 'Otro usuario actualizó esta lista. Se cargó la versión más reciente para que revises los cambios.',
          code: 'VERSION_CONFLICT',
          list: computeListDetail(dist, listId),
        });
      } else res.status(400).json({error: m || 'No se pudo actualizar la lista.'});
    }
  });

  router.delete('/api/d/:dist/lists/:listId', (req: Request, res: Response) => {
    if (!req.authUser?.isOwner) {
      res.status(403).json({error: 'Solo el propietario puede eliminar listas.'});
      return;
    }
    const dist = parseDistributor(req.params.dist)!;
    const listId = getParamStr(req.params.listId);
    try {
      withImmediateTransaction((db) => {
        const list = db
          .prepare('SELECT id, status FROM lists WHERE id = ? AND distributor_id = ?')
          .get(listId, dist) as {id: string; status: string} | undefined;
        if (!list) throw new Error('NOT_FOUND');
        // Orden seguro para claves foráneas al borrar listas finalizadas (con documento/finalización) o abiertas
        db.prepare('DELETE FROM finalizations WHERE list_id = ? AND distributor_id = ?').run(listId, dist);
        db.prepare('DELETE FROM documents WHERE list_id = ? AND distributor_id = ?').run(listId, dist);
        db.prepare('DELETE FROM lists WHERE id = ? AND distributor_id = ?').run(listId, dist);
      });
      res.json({ok: true});
    } catch (err) {
      const m = err instanceof Error ? err.message : '';
      if (m === 'NOT_FOUND') res.status(404).json({error: 'Lista no encontrada.', code: 'LIST_NOT_FOUND'});
      else res.status(500).json({error: 'No se pudo eliminar la lista.'});
    }
  });

  // Agregar línea a sección de compra (§17 y §17.1)
  router.post('/api/d/:dist/lists/:listId/purchase-items', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const listId = getParamStr(req.params.listId);
    const identityId = String(req.body?.identityId || '').trim();
    const quantity = validatePositiveInt(req.body?.quantity);
    const currencyTag: CurrencyTag = req.body?.currencyTag === 'USD' ? 'USD' : 'VES';
    const rawVariant = req.body?.variant as string | undefined;

    if (!identityId) {
      res.status(400).json({error: 'Selecciona un producto válido.'});
      return;
    }
    if (quantity === null) {
      res.status(400).json({error: 'La cantidad debe ser un entero positivo.'});
      return;
    }

    try {
      withImmediateTransaction((db) => {
        const list = db
          .prepare('SELECT type, status FROM lists WHERE id = ? AND distributor_id = ?')
          .get(listId, dist) as {type: ListType; status: string} | undefined;
        if (!list) throw new Error('NOT_FOUND');
        if (list.status === 'finalized') throw new Error('FINALIZED');
        if (list.type === 'consultation') throw new Error('WRONG_SECTION');

        const dup = db
          .prepare("SELECT id FROM list_items WHERE list_id = ? AND distributor_id = ? AND section = 'purchase' AND identity_id = ?")
          .get(listId, dist, identityId);
        if (dup) throw new Error('DUPLICATE');

        const distRow = db
          .prepare('SELECT active_load_id FROM distributors WHERE id = ?')
          .get(dist) as {active_load_id: string | null};
        if (!distRow.active_load_id) throw new Error('NO_PRICE');

        const cat = db
          .prepare('SELECT * FROM catalog_entries WHERE load_id = ? AND distributor_id = ? AND identity_id = ?')
          .get(distRow.active_load_id, dist, identityId) as
          | {
              pdf_name: string;
              box_price_bs_cents: number | null;
              retail_usd_cents: number | null;
              retail_bs_cents: number | null;
              price2_usd_cents: number | null;
              price2_bs_cents: number | null;
              price2_qty: number | null;
              price2_unit: string | null;
              price3_usd_cents: number | null;
              price3_bs_cents: number | null;
              price3_qty: number | null;
              price3_unit: string | null;
            }
          | undefined;
        if (!cat) throw new Error('NO_PRICE');

        let variant: PurchaseVariantKey = 'box';
        let unitBs: number | null = null;
        let unitUsd: number | null = null;
        let docQty: number | null = null;
        let docUnit: string | null = null;

        if (dist === 'fc') {
          variant = 'box';
          unitBs = cat.box_price_bs_cents;
        } else {
          if (rawVariant === 'retail') {
            variant = 'retail';
            unitBs = cat.retail_bs_cents;
            unitUsd = cat.retail_usd_cents;
          } else if (rawVariant === 'price3') {
            variant = 'price3';
            unitBs = cat.price3_bs_cents;
            unitUsd = cat.price3_usd_cents;
            docQty = cat.price3_qty;
            docUnit = cat.price3_unit;
          } else {
            variant = 'price2';
            unitBs = cat.price2_bs_cents;
            unitUsd = cat.price2_usd_cents;
            docQty = cat.price2_qty;
            docUnit = cat.price2_unit;
          }
        }

        if (unitBs === null) throw new Error('NO_PRICE');

        const maxPos = (
          db
            .prepare("SELECT COALESCE(MAX(position), -1) as m FROM list_items WHERE list_id = ? AND section = 'purchase'")
            .get(listId) as {m: number}
        ).m;

        db.prepare(`
          INSERT INTO list_items (
            id, list_id, distributor_id, section, identity_id, shop_item_id, manual_name,
            fallback_name, quantity, position, currency_tag, variant,
            unit_price_bs_cents, unit_price_usd_cents, doc_quantity, doc_unit, has_price
          ) VALUES (?, ?, ?, 'purchase', ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        `).run(
          crypto.randomUUID(),
          listId,
          dist,
          identityId,
          cat.pdf_name,
          quantity,
          maxPos + 1,
          currencyTag,
          variant,
          unitBs,
          unitUsd,
          docQty,
          docUnit
        );

        db.prepare('UPDATE lists SET version = version + 1 WHERE id = ? AND distributor_id = ?').run(listId, dist);
      });

      res.status(201).json({list: computeListDetail(dist, listId), message: 'Producto agregado a la lista.'});
    } catch (err) {
      const m = err instanceof Error ? err.message : '';
      if (m === 'DUPLICATE' || m.includes('UNIQUE')) {
        res.status(409).json({
          error: 'Este producto ya está en la lista. Para modificar su cantidad, edítalo directamente en la lista.',
          code: 'DUPLICATE_PURCHASE',
        });
      } else if (m === 'NO_PRICE') {
        res.status(400).json({
          error: 'Este producto está sin precio y solo puede agregarse a una lista de consulta.',
        });
      } else if (m === 'FINALIZED') {
        res.status(409).json({
          error: 'Esta lista ya fue finalizada en otra sesión.',
          code: 'LIST_FINALIZED',
          list: computeListDetail(dist, listId),
        });
      } else if (m === 'NOT_FOUND') {
        res.status(404).json({error: 'La lista no existe o fue eliminada.', code: 'LIST_NOT_FOUND'});
      } else {
        res.status(400).json({error: 'No se pudo agregar el producto.'});
      }
    }
  });

  // Editar línea de compra abierta con protección contra sobrescritura ciega
  router.patch('/api/d/:dist/lists/:listId/purchase-items/:itemId', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const listId = getParamStr(req.params.listId);
    const itemId = getParamStr(req.params.itemId);
    const rawExpectedVer = req.body?.expectedVersion ?? req.body?.version;
    const expectedVersion = rawExpectedVer !== undefined && rawExpectedVer !== null ? Number(rawExpectedVer) : null;

    try {
      withImmediateTransaction((db) => {
        const list = db
          .prepare('SELECT status, version FROM lists WHERE id = ? AND distributor_id = ?')
          .get(listId, dist) as {status: string; version: number} | undefined;
        if (!list) throw new Error('LIST_NOT_FOUND');
        if (list.status === 'finalized') throw new Error('FINALIZED');

        const item = db
          .prepare("SELECT * FROM list_items WHERE id = ? AND list_id = ? AND distributor_id = ? AND section = 'purchase'")
          .get(itemId, listId, dist) as
          | {
              id: string;
              identity_id: string | null;
              quantity: number;
              currency_tag: CurrencyTag;
              variant: PurchaseVariantKey;
              unit_price_bs_cents: number | null;
              unit_price_usd_cents: number | null;
              doc_quantity: number | null;
              doc_unit: string | null;
              has_price: number;
            }
          | undefined;
        if (!item) throw new Error('ITEM_NOT_FOUND');
        if (expectedVersion !== null && list.version !== expectedVersion) {
          throw new Error('VERSION_CONFLICT');
        }

        const nextQty = req.body?.quantity !== undefined ? validatePositiveInt(req.body.quantity) : item.quantity;
        if (nextQty === null) throw new Error('La cantidad debe ser un entero positivo.');

        const nextTag: CurrencyTag =
          req.body?.currencyTag === 'USD' ? 'USD' : req.body?.currencyTag === 'VES' ? 'VES' : item.currency_tag;

        let nextVariant = item.variant;
        let nextUnitBs = item.unit_price_bs_cents;
        let nextUnitUsd = item.unit_price_usd_cents;
        let nextDocQty = item.doc_quantity;
        let nextDocUnit = item.doc_unit;
        let nextHasPrice = item.has_price;

        if (dist === 'wye' && req.body?.variant && req.body.variant !== item.variant && item.identity_id) {
          const distRow = db.prepare("SELECT active_load_id FROM distributors WHERE id = 'wye'").get() as {active_load_id: string | null};
          const cat = db
            .prepare("SELECT * FROM catalog_entries WHERE load_id = ? AND distributor_id = 'wye' AND identity_id = ?")
            .get(distRow.active_load_id ?? '', item.identity_id) as
            | {
                retail_usd_cents: number;
                retail_bs_cents: number;
                price2_usd_cents: number;
                price2_bs_cents: number;
                price2_qty: number;
                price2_unit: string;
                price3_usd_cents: number;
                price3_bs_cents: number;
                price3_qty: number;
                price3_unit: string;
              }
            | undefined;
          if (!cat) throw new Error('Este producto está sin precio en el catálogo vigente.');
          if (req.body.variant === 'retail') {
            nextVariant = 'retail';
            nextUnitBs = cat.retail_bs_cents;
            nextUnitUsd = cat.retail_usd_cents;
            nextDocQty = null;
            nextDocUnit = null;
          } else if (req.body.variant === 'price3') {
            nextVariant = 'price3';
            nextUnitBs = cat.price3_bs_cents;
            nextUnitUsd = cat.price3_usd_cents;
            nextDocQty = cat.price3_qty;
            nextDocUnit = cat.price3_unit;
          } else {
            nextVariant = 'price2';
            nextUnitBs = cat.price2_bs_cents;
            nextUnitUsd = cat.price2_usd_cents;
            nextDocQty = cat.price2_qty;
            nextDocUnit = cat.price2_unit;
          }
          nextHasPrice = 1;
        }

        const changed =
          nextQty !== item.quantity ||
          nextTag !== item.currency_tag ||
          nextVariant !== item.variant ||
          nextUnitBs !== item.unit_price_bs_cents ||
          nextHasPrice !== item.has_price;
        if (!changed) return;

        db.prepare(`
          UPDATE list_items
          SET quantity = ?, currency_tag = ?, variant = ?,
              unit_price_bs_cents = ?, unit_price_usd_cents = ?,
              doc_quantity = ?, doc_unit = ?, has_price = ?
          WHERE id = ? AND distributor_id = ?
        `).run(nextQty, nextTag, nextVariant, nextUnitBs, nextUnitUsd, nextDocQty, nextDocUnit, nextHasPrice, itemId, dist);

        db.prepare('UPDATE lists SET version = version + 1 WHERE id = ? AND distributor_id = ?').run(listId, dist);
      });
      res.json({list: computeListDetail(dist, listId)});
    } catch (err) {
      const m = err instanceof Error ? err.message : '';
      if (m === 'LIST_NOT_FOUND') {
        res.status(404).json({error: 'La lista no existe o fue eliminada.', code: 'LIST_NOT_FOUND'});
      } else if (m === 'ITEM_NOT_FOUND') {
        res.status(404).json({
          error: 'Este producto ya fue eliminado o movido por otro usuario.',
          code: 'ITEM_NOT_FOUND',
          list: computeListDetail(dist, listId),
        });
      } else if (m === 'FINALIZED') {
        res.status(409).json({
          error: 'Esta lista ya fue finalizada en otra sesión.',
          code: 'LIST_FINALIZED',
          list: computeListDetail(dist, listId),
        });
      } else if (m === 'VERSION_CONFLICT') {
        res.status(409).json({
          error: 'Otro usuario actualizó esta lista. Se cargó la versión más reciente para que revises los cambios.',
          code: 'VERSION_CONFLICT',
          list: computeListDetail(dist, listId),
        });
      } else {
        res.status(400).json({error: m || 'No se pudo actualizar la línea.'});
      }
    }
  });

  // Agregar producto a consulta (Mi Tienda incluso Sin precio, o manual en mayúsculas §18)
  router.post('/api/d/:dist/lists/:listId/consultation-items', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const listId = getParamStr(req.params.listId);
    const shopItemId = req.body?.shopItemId ? String(req.body.shopItemId).trim() : null;
    const rawManual = req.body?.manualName ? String(req.body.manualName) : '';
    const quantity = req.body?.quantity !== undefined ? validatePositiveInt(req.body.quantity) : 1;

    if (quantity === null) {
      res.status(400).json({error: 'La cantidad referencial debe ser un entero positivo.'});
      return;
    }

    try {
      withImmediateTransaction((db) => {
        const list = db
          .prepare('SELECT type, status FROM lists WHERE id = ? AND distributor_id = ?')
          .get(listId, dist) as {type: ListType; status: string} | undefined;
        if (!list) throw new Error('NOT_FOUND');
        if (list.status === 'finalized') throw new Error('FINALIZED');
        if (list.type === 'purchase') throw new Error('WRONG_SECTION');

        const existingItems = db
          .prepare(`
            SELECT li.shop_item_id, li.manual_name, li.fallback_name, si.custom_name, si.is_removed
            FROM list_items li
            LEFT JOIN shop_items si ON si.id = li.shop_item_id AND si.distributor_id = li.distributor_id
            WHERE li.list_id = ? AND li.distributor_id = ? AND li.section = 'consultation'
          `)
          .all(listId, dist) as Array<{
          shop_item_id: string | null;
          manual_name: string | null;
          fallback_name: string;
          custom_name: string | null;
          is_removed: number | null;
        }>;

        let identityId: string | null = null;
        let finalManualName: string | null = null;
        let fallbackName = '';

        if (shopItemId) {
          const shop = db
            .prepare('SELECT id, identity_id, custom_name FROM shop_items WHERE id = ? AND distributor_id = ? AND is_removed = 0')
            .get(shopItemId, dist) as {id: string; identity_id: string; custom_name: string} | undefined;
          if (!shop) throw new Error('Producto de Mi Tienda no encontrado.');

          // Duplicado por misma entidad de tienda
          if (existingItems.some((e) => e.shop_item_id === shop.id)) {
            throw new Error('DUPLICATE_CONSULT');
          }
          identityId = shop.identity_id;
          fallbackName = toUpperClean(shop.custom_name);
        } else {
          const cleaned = toUpperClean(rawManual);
          if (!cleaned || cleaned.length > 200) {
            throw new Error('Escribe un nombre de producto válido (máximo 200 caracteres).');
          }
          const key = normalizeConsultationKey(cleaned);
          const collides = existingItems.some((e) => {
            const effName =
              e.shop_item_id && e.is_removed === 0 && e.custom_name
                ? e.custom_name
                : e.manual_name || e.fallback_name;
            return normalizeConsultationKey(effName) === key;
          });
          if (collides) {
            throw new Error('DUPLICATE_CONSULT');
          }
          finalManualName = cleaned;
          fallbackName = cleaned;
        }

        const maxPos = (
          db
            .prepare("SELECT COALESCE(MAX(position), -1) as m FROM list_items WHERE list_id = ? AND section = 'consultation'")
            .get(listId) as {m: number}
        ).m;

        db.prepare(`
          INSERT INTO list_items (
            id, list_id, distributor_id, section, identity_id, shop_item_id, manual_name,
            fallback_name, quantity, position, currency_tag, variant, has_price
          ) VALUES (?, ?, ?, 'consultation', ?, ?, ?, ?, ?, ?, 'VES', NULL, 0)
        `).run(
          crypto.randomUUID(),
          listId,
          dist,
          identityId,
          shopItemId,
          finalManualName,
          fallbackName,
          quantity,
          maxPos + 1
        );

        db.prepare('UPDATE lists SET version = version + 1 WHERE id = ? AND distributor_id = ?').run(listId, dist);
      });

      res.status(201).json({
        list: computeListDetail(dist, listId),
        message: 'Producto agregado a la consulta.',
      });
    } catch (err) {
      const m = err instanceof Error ? err.message : '';
      if (m === 'DUPLICATE_CONSULT' || m.includes('UNIQUE')) {
        res.status(409).json({
          error: 'Este producto ya está en la consulta. Para modificar su cantidad, edítalo directamente en la lista.',
          code: 'DUPLICATE_CONSULT',
        });
      } else if (m === 'NOT_FOUND') {
        res.status(404).json({error: 'La lista no existe o fue eliminada.', code: 'LIST_NOT_FOUND'});
      } else if (m === 'FINALIZED') {
        res.status(409).json({
          error: 'Esta lista ya fue finalizada en otra sesión.',
          code: 'LIST_FINALIZED',
          list: computeListDetail(dist, listId),
        });
      } else {
        res.status(400).json({error: m || 'No se pudo agregar a la consulta.'});
      }
    }
  });

  // Editar línea de consulta abierta (no permite crear duplicado manual §18.1, protege contra sobrescritura ciega)
  router.patch('/api/d/:dist/lists/:listId/consultation-items/:itemId', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const listId = getParamStr(req.params.listId);
    const itemId = getParamStr(req.params.itemId);
    const rawExpectedVer = req.body?.expectedVersion ?? req.body?.version;
    const expectedVersion = rawExpectedVer !== undefined && rawExpectedVer !== null ? Number(rawExpectedVer) : null;

    try {
      withImmediateTransaction((db) => {
        const list = db
          .prepare('SELECT status, version FROM lists WHERE id = ? AND distributor_id = ?')
          .get(listId, dist) as {status: string; version: number} | undefined;
        if (!list) throw new Error('LIST_NOT_FOUND');
        if (list.status === 'finalized') throw new Error('FINALIZED');

        const item = db
          .prepare("SELECT * FROM list_items WHERE id = ? AND list_id = ? AND distributor_id = ? AND section = 'consultation'")
          .get(itemId, listId, dist) as
          | {id: string; shop_item_id: string | null; manual_name: string | null; fallback_name: string; quantity: number}
          | undefined;
        if (!item) throw new Error('ITEM_NOT_FOUND');
        if (expectedVersion !== null && list.version !== expectedVersion) {
          throw new Error('VERSION_CONFLICT');
        }

        const nextQty = req.body?.quantity !== undefined ? validatePositiveInt(req.body.quantity) : item.quantity;
        if (nextQty === null) throw new Error('La cantidad referencial debe ser un entero positivo.');

        let nextManual = item.manual_name;
        let nextFallback = item.fallback_name;
        if (item.shop_item_id === null && req.body?.manualName !== undefined) {
          const cleaned = toUpperClean(String(req.body.manualName));
          if (!cleaned || cleaned.length > 200) {
            throw new Error('El nombre debe tener entre 1 y 200 caracteres.');
          }
          const key = normalizeConsultationKey(cleaned);
          const others = db
            .prepare(`
              SELECT li.id, li.shop_item_id, li.manual_name, li.fallback_name, si.custom_name, si.is_removed
              FROM list_items li
              LEFT JOIN shop_items si ON si.id = li.shop_item_id AND si.distributor_id = li.distributor_id
              WHERE li.list_id = ? AND li.distributor_id = ? AND li.section = 'consultation' AND li.id != ?
            `)
            .all(listId, dist, itemId) as Array<{
            id: string;
            shop_item_id: string | null;
            manual_name: string | null;
            fallback_name: string;
            custom_name: string | null;
            is_removed: number | null;
          }>;
          const dup = others.some((e) => {
            const effName =
              e.shop_item_id && e.is_removed === 0 && e.custom_name
                ? e.custom_name
                : e.manual_name || e.fallback_name;
            return normalizeConsultationKey(effName) === key;
          });
          if (dup) throw new Error('DUPLICATE_CONSULT');
          nextManual = cleaned;
          nextFallback = cleaned;
        }

        if (nextQty === item.quantity && nextManual === item.manual_name && nextFallback === item.fallback_name) {
          return;
        }

        db.prepare('UPDATE list_items SET quantity = ?, manual_name = ?, fallback_name = ? WHERE id = ? AND distributor_id = ?').run(
          nextQty,
          nextManual,
          nextFallback,
          itemId,
          dist
        );
        db.prepare('UPDATE lists SET version = version + 1 WHERE id = ? AND distributor_id = ?').run(listId, dist);
      });
      res.json({list: computeListDetail(dist, listId)});
    } catch (err) {
      const m = err instanceof Error ? err.message : '';
      if (m === 'DUPLICATE_CONSULT') {
        res.status(409).json({
          error: 'Este producto ya está en la consulta. Para modificar su cantidad, edítalo directamente en la lista.',
        });
      } else if (m === 'LIST_NOT_FOUND') {
        res.status(404).json({error: 'La lista no existe o fue eliminada.', code: 'LIST_NOT_FOUND'});
      } else if (m === 'ITEM_NOT_FOUND') {
        res.status(404).json({
          error: 'Este producto ya fue eliminado por otro usuario.',
          code: 'ITEM_NOT_FOUND',
          list: computeListDetail(dist, listId),
        });
      } else if (m === 'FINALIZED') {
        res.status(409).json({
          error: 'Esta lista ya fue finalizada en otra sesión.',
          code: 'LIST_FINALIZED',
          list: computeListDetail(dist, listId),
        });
      } else if (m === 'VERSION_CONFLICT') {
        res.status(409).json({
          error: 'Otro usuario actualizó esta lista. Se cargó la versión más reciente para que revises los cambios.',
          code: 'VERSION_CONFLICT',
          list: computeListDetail(dist, listId),
        });
      } else {
        res.status(400).json({error: m || 'No se pudo actualizar.'});
      }
    }
  });

  // Eliminar línea de compra o consulta con control de versión y sin falsos éxitos
  router.delete('/api/d/:dist/lists/:listId/items/:itemId', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const listId = getParamStr(req.params.listId);
    const itemId = getParamStr(req.params.itemId);
    const rawExpectedVer = req.body?.expectedVersion ?? req.body?.version ?? req.query?.expectedVersion;
    const expectedVersion = rawExpectedVer !== undefined && rawExpectedVer !== null && rawExpectedVer !== '' ? Number(rawExpectedVer) : null;
    try {
      withImmediateTransaction((db) => {
        const list = db
          .prepare('SELECT status, version FROM lists WHERE id = ? AND distributor_id = ?')
          .get(listId, dist) as {status: string; version: number} | undefined;
        if (!list) throw new Error('LIST_NOT_FOUND');
        if (list.status === 'finalized') throw new Error('FINALIZED');
        const exists = db
          .prepare('SELECT id FROM list_items WHERE id = ? AND list_id = ? AND distributor_id = ?')
          .get(itemId, listId, dist) as {id: string} | undefined;
        if (!exists) throw new Error('ITEM_NOT_FOUND');
        if (expectedVersion !== null && list.version !== expectedVersion) {
          throw new Error('VERSION_CONFLICT');
        }
        db.prepare('DELETE FROM list_items WHERE id = ? AND list_id = ? AND distributor_id = ?').run(itemId, listId, dist);
        db.prepare('UPDATE lists SET version = version + 1 WHERE id = ? AND distributor_id = ?').run(listId, dist);
      });
      res.json({list: computeListDetail(dist, listId)});
    } catch (err) {
      const m = err instanceof Error ? err.message : '';
      if (m === 'LIST_NOT_FOUND') {
        res.status(404).json({error: 'La lista no existe o fue eliminada.', code: 'LIST_NOT_FOUND'});
      } else if (m === 'ITEM_NOT_FOUND') {
        res.status(404).json({
          error: 'Este producto ya fue eliminado o movido por otro usuario.',
          code: 'ITEM_NOT_FOUND',
          list: computeListDetail(dist, listId),
        });
      } else if (m === 'FINALIZED') {
        res.status(409).json({
          error: 'Esta lista ya fue finalizada en otra sesión.',
          code: 'LIST_FINALIZED',
          list: computeListDetail(dist, listId),
        });
      } else if (m === 'VERSION_CONFLICT') {
        res.status(409).json({
          error: 'Otro usuario actualizó esta lista. Se cargó la versión más reciente para que revises los cambios.',
          code: 'VERSION_CONFLICT',
          list: computeListDetail(dist, listId),
        });
      } else {
        res.status(400).json({error: m || 'No se pudo quitar la línea.'});
      }
    }
  });

  // Mover producto Sin precio de compra a consulta (§19) con control de versión
  router.post('/api/d/:dist/lists/:listId/items/:itemId/move-to-consultation', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const listId = getParamStr(req.params.listId);
    const itemId = getParamStr(req.params.itemId);
    const rawExpectedVer = req.body?.expectedVersion ?? req.body?.version;
    const expectedVersion = rawExpectedVer !== undefined && rawExpectedVer !== null ? Number(rawExpectedVer) : null;

    try {
      withImmediateTransaction((db) => {
        const list = db
          .prepare('SELECT type, status, version FROM lists WHERE id = ? AND distributor_id = ?')
          .get(listId, dist) as {type: ListType; status: string; version: number} | undefined;
        if (!list) throw new Error('LIST_NOT_FOUND');
        if (list.status === 'finalized') throw new Error('FINALIZED');
        if (list.type !== 'linked') {
          throw new Error('Vincula esta lista a una consulta primero para mover productos a la sección de consulta.');
        }

        const item = db
          .prepare("SELECT * FROM list_items WHERE id = ? AND list_id = ? AND distributor_id = ? AND section = 'purchase'")
          .get(itemId, listId, dist) as
          | {id: string; identity_id: string | null; fallback_name: string; quantity: number}
          | undefined;
        if (!item) throw new Error('ITEM_NOT_FOUND');
        if (expectedVersion !== null && list.version !== expectedVersion) {
          throw new Error('VERSION_CONFLICT');
        }

        // Usar nombre de Mi Tienda si existe; si no, último documental conocido
        const shop = item.identity_id
          ? (db
              .prepare('SELECT id, custom_name FROM shop_items WHERE distributor_id = ? AND identity_id = ? AND is_removed = 0')
              .get(dist, item.identity_id) as {id: string; custom_name: string} | undefined)
          : undefined;
        const targetName = toUpperClean(shop?.custom_name || item.fallback_name);
        const key = normalizeConsultationKey(targetName);

        const consultItems = db
          .prepare(`
            SELECT li.shop_item_id, li.manual_name, li.fallback_name, si.custom_name, si.is_removed
            FROM list_items li
            LEFT JOIN shop_items si ON si.id = li.shop_item_id AND si.distributor_id = li.distributor_id
            WHERE li.list_id = ? AND li.distributor_id = ? AND li.section = 'consultation'
          `)
          .all(listId, dist) as Array<{
          shop_item_id: string | null;
          manual_name: string | null;
          fallback_name: string;
          custom_name: string | null;
          is_removed: number | null;
        }>;

        const duplicate = consultItems.some((e) => {
          if (shop && e.shop_item_id === shop.id) return true;
          const eff =
            e.shop_item_id && e.is_removed === 0 && e.custom_name
              ? e.custom_name
              : e.manual_name || e.fallback_name;
          return normalizeConsultationKey(eff) === key;
        });

        if (duplicate) {
          throw new Error('DUPLICATE_CONSULT');
        }

        const maxPos = (
          db
            .prepare("SELECT COALESCE(MAX(position), -1) as m FROM list_items WHERE list_id = ? AND section = 'consultation'")
            .get(listId) as {m: number}
        ).m;

        db.prepare(`
          INSERT INTO list_items (
            id, list_id, distributor_id, section, identity_id, shop_item_id, manual_name,
            fallback_name, quantity, position, currency_tag, variant, has_price
          ) VALUES (?, ?, ?, 'consultation', ?, ?, ?, ?, ?, ?, 'VES', NULL, 0)
        `).run(
          crypto.randomUUID(),
          listId,
          dist,
          item.identity_id,
          shop?.id ?? null,
          shop ? null : targetName,
          targetName,
          item.quantity,
          maxPos + 1
        );

        db.prepare('DELETE FROM list_items WHERE id = ? AND distributor_id = ?').run(itemId, dist);
        db.prepare('UPDATE lists SET version = version + 1 WHERE id = ? AND distributor_id = ?').run(listId, dist);
      });

      res.json({list: computeListDetail(dist, listId), message: 'Producto movido a la consulta.'});
    } catch (err) {
      const m = err instanceof Error ? err.message : '';
      if (m === 'DUPLICATE_CONSULT') {
        res.status(409).json({
          error: 'Este producto ya está en la consulta. No se movió ni se sumaron cantidades.',
          code: 'DUPLICATE_CONSULT',
          list: computeListDetail(dist, listId),
        });
      } else if (m === 'LIST_NOT_FOUND') {
        res.status(404).json({error: 'La lista no existe o fue eliminada.', code: 'LIST_NOT_FOUND'});
      } else if (m === 'ITEM_NOT_FOUND') {
        res.status(404).json({
          error: 'Este producto ya fue eliminado o movido por otro usuario.',
          code: 'ITEM_NOT_FOUND',
          list: computeListDetail(dist, listId),
        });
      } else if (m === 'FINALIZED') {
        res.status(409).json({
          error: 'Esta lista ya fue finalizada en otra sesión.',
          code: 'LIST_FINALIZED',
          list: computeListDetail(dist, listId),
        });
      } else if (m === 'VERSION_CONFLICT') {
        res.status(409).json({
          error: 'Otro usuario actualizó esta lista. Se cargó la versión más reciente para que revises los cambios.',
          code: 'VERSION_CONFLICT',
          list: computeListDetail(dist, listId),
        });
      } else {
        res.status(400).json({error: m || 'No se pudo mover el producto.'});
      }
    }
  });

  // Reordenar elementos por sección (todo o nada, validando versión y conjunto exacto)
  router.put('/api/d/:dist/lists/:listId/reorder', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const listId = getParamStr(req.params.listId);
    const section = req.body?.section as ListSection;
    const orderedIds = Array.isArray(req.body?.orderedIds)
      ? (req.body.orderedIds as unknown[]).map((v) => String(v))
      : null;
    const rawExpectedVer = req.body?.expectedVersion ?? req.body?.version;
    const expectedVersion = rawExpectedVer !== undefined && rawExpectedVer !== null ? Number(rawExpectedVer) : null;

    if ((section !== 'purchase' && section !== 'consultation') || !orderedIds || new Set(orderedIds).size !== orderedIds.length) {
      res.status(400).json({error: 'Datos de orden inválidos.'});
      return;
    }

    try {
      withImmediateTransaction((db) => {
        const list = db
          .prepare('SELECT status, version FROM lists WHERE id = ? AND distributor_id = ?')
          .get(listId, dist) as {status: string; version: number} | undefined;
        if (!list) throw new Error('LIST_NOT_FOUND');
        if (list.status === 'finalized') throw new Error('FINALIZED');
        if (expectedVersion !== null && list.version !== expectedVersion) {
          throw new Error('VERSION_CONFLICT');
        }
        const currentRows = db
          .prepare('SELECT id FROM list_items WHERE list_id = ? AND distributor_id = ? AND section = ?')
          .all(listId, dist, section) as Array<{id: string}>;
        const currentSet = new Set(currentRows.map((r) => r.id));
        if (currentSet.size !== orderedIds.length || orderedIds.some((id) => !currentSet.has(id))) {
          throw new Error('REORDER_CONFLICT');
        }
        const upd = db.prepare('UPDATE list_items SET position = ? WHERE id = ? AND list_id = ? AND distributor_id = ? AND section = ?');
        orderedIds.forEach((id, idx) => upd.run(idx, id, listId, dist, section));
        db.prepare('UPDATE lists SET version = version + 1 WHERE id = ? AND distributor_id = ?').run(listId, dist);
      });
      res.json({list: computeListDetail(dist, listId)});
    } catch (err) {
      const m = err instanceof Error ? err.message : '';
      if (m === 'LIST_NOT_FOUND') {
        res.status(404).json({error: 'La lista no existe o fue eliminada.', code: 'LIST_NOT_FOUND'});
      } else if (m === 'FINALIZED') {
        res.status(409).json({
          error: 'Esta lista ya fue finalizada en otra sesión.',
          code: 'LIST_FINALIZED',
          list: computeListDetail(dist, listId),
        });
      } else if (m === 'VERSION_CONFLICT' || m === 'REORDER_CONFLICT') {
        res.status(409).json({
          error:
            m === 'REORDER_CONFLICT'
              ? 'Otro usuario agregó o quitó productos en esta lista. Se actualizó el contenido antes de reordenar.'
              : 'Otro usuario actualizó esta lista. Se cargó la versión más reciente para que revises los cambios.',
          code: 'VERSION_CONFLICT',
          list: computeListDetail(dist, listId),
        });
      } else {
        res.status(400).json({error: m || 'No se pudo guardar el orden.'});
      }
    }
  });

  // Vincular dos listas abiertas compatibles (§19)
  router.post('/api/d/:dist/lists/link', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const purchaseListId = String(req.body?.purchaseListId || '').trim();
    const consultationListId = String(req.body?.consultationListId || '').trim();

    if (!purchaseListId || !consultationListId || purchaseListId === consultationListId) {
      res.status(400).json({error: 'No se pudieron vincular las listas.'});
      return;
    }

    try {
      const targetId = withImmediateTransaction((db) => {
        const pList = db
          .prepare('SELECT id, name, type, status, last_synced_load_id FROM lists WHERE id = ? AND distributor_id = ?')
          .get(purchaseListId, dist) as {id: string; name: string; type: ListType; status: string; last_synced_load_id: string | null} | undefined;
        const cList = db
          .prepare('SELECT id, name, type, status FROM lists WHERE id = ? AND distributor_id = ?')
          .get(consultationListId, dist) as {id: string; name: string; type: ListType; status: string} | undefined;

        if (!pList || !cList || pList.status !== 'open' || cList.status !== 'open') {
          throw new Error('LINK_CONFLICT');
        }
        if (pList.type !== 'purchase' || cList.type !== 'consultation') {
          throw new Error('Selecciona una lista de compra y una lista de consulta compatibles.');
        }

        // §19 Se fusionan en una sola lista vinculada conservando el nombre de la compra
        db.prepare("UPDATE lists SET type = 'linked', version = version + 1 WHERE id = ? AND distributor_id = ?").run(
          pList.id,
          dist
        );
        db.prepare("UPDATE list_items SET list_id = ? WHERE list_id = ? AND distributor_id = ? AND section = 'consultation'").run(
          pList.id,
          cList.id,
          dist
        );
        db.prepare('DELETE FROM lists WHERE id = ? AND distributor_id = ?').run(cList.id, dist);
        return pList.id;
      });

      res.json({list: computeListDetail(dist, targetId), message: 'Listas vinculadas.'});
    } catch (err) {
      const m = err instanceof Error ? err.message : '';
      if (m === 'LINK_CONFLICT') {
        res.status(409).json({
          error: 'Una de las listas ya fue vinculada o eliminada en otra sesión.',
          code: 'LINK_CONFLICT',
        });
      } else {
        res.status(400).json({error: m || 'No se pudieron vincular las listas.'});
      }
    }
  });

  // Finalización permanente, transaccional e idempotente (§21) con verificación de versión de lista
  router.post('/api/d/:dist/lists/:listId/finalize', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const listId = getParamStr(req.params.listId);
    const expectedCatalogLoadId = req.body?.expectedCatalogLoadId as string | null | undefined;
    const rawExpectedListVer = req.body?.expectedListVersion ?? req.body?.version;
    const expectedListVersion =
      rawExpectedListVer !== undefined && rawExpectedListVer !== null ? Number(rawExpectedListVer) : null;

    try {
      const outcome = withImmediateTransaction((db) => {
        const list = db
          .prepare('SELECT * FROM lists WHERE id = ? AND distributor_id = ?')
          .get(listId, dist) as
          | {id: string; name: string; type: ListType; status: string; version: number}
          | undefined;
        if (!list) throw new Error('NOT_FOUND');

        // Idempotencia: si ya fue finalizada, devolver el mismo documento sin duplicar
        if (list.status === 'finalized') {
          const existingDoc = db
            .prepare('SELECT * FROM documents WHERE list_id = ? AND distributor_id = ?')
            .get(listId, dist) as Parameters<typeof buildDocumentDTO>[0] | undefined;
          if (existingDoc) {
            return {document: buildDocumentDTO(existingDoc), alreadyFinalized: true};
          }
        }

        const distRow = db
          .prepare('SELECT active_load_id FROM distributors WHERE id = ?')
          .get(dist) as {active_load_id: string | null};

        const purchaseCountRow = db
          .prepare("SELECT COUNT(*) as c FROM list_items WHERE list_id = ? AND distributor_id = ? AND section = 'purchase'")
          .get(listId, dist) as {c: number};

        // §20 Si la lista tiene compra y cambió el catálogo vigente, informar CATALOG_CHANGED antes que LIST_CHANGED
        if (
          purchaseCountRow.c > 0 &&
          expectedCatalogLoadId !== undefined &&
          expectedCatalogLoadId !== distRow.active_load_id
        ) {
          throw new Error('CATALOG_CHANGED');
        }

        // Detectar cambios concurrentes en la lista antes de cerrar permanentemente
        if (expectedListVersion !== null && list.version !== expectedListVersion) {
          throw new Error('LIST_CHANGED');
        }

        const purchaseRows = db
          .prepare(`
            SELECT li.*, ce.pdf_name as cat_pdf_name
            FROM list_items li
            LEFT JOIN catalog_entries ce
              ON ce.load_id = ? AND ce.distributor_id = li.distributor_id AND ce.identity_id = li.identity_id
            WHERE li.list_id = ? AND li.distributor_id = ? AND li.section = 'purchase'
          `)
          .all(distRow.active_load_id ?? '', listId, dist) as Array<{
          identity_id: string | null;
          cat_pdf_name: string | null;
          fallback_name: string;
          quantity: number;
          currency_tag: CurrencyTag;
          variant: PurchaseVariantKey | null;
          unit_price_bs_cents: number | null;
          unit_price_usd_cents: number | null;
          doc_quantity: number | null;
          doc_unit: string | null;
          has_price: number;
        }>;

        const consultRows = db
          .prepare(`
            SELECT li.*, si.custom_name as shop_custom_name, si.is_removed as shop_is_removed
            FROM list_items li
            LEFT JOIN shop_items si ON si.id = li.shop_item_id AND si.distributor_id = li.distributor_id
            WHERE li.list_id = ? AND li.distributor_id = ? AND li.section = 'consultation'
          `)
          .all(listId, dist) as Array<{
          shop_item_id: string | null;
          manual_name: string | null;
          fallback_name: string;
          quantity: number;
          shop_custom_name: string | null;
          shop_is_removed: number | null;
        }>;

        if (purchaseRows.length === 0 && consultRows.length === 0) {
          throw new Error('EMPTY_LIST');
        }

        const hasInvoice = purchaseRows.length > 0;
        const hasConstancia = consultRows.length > 0;

        // §20 Si hay sección de compra con elementos y cambió el catálogo mientras se confirmaba, detener
        if (hasInvoice && expectedCatalogLoadId !== undefined && expectedCatalogLoadId !== distRow.active_load_id) {
          throw new Error('CATALOG_CHANGED');
        }

        let rateCents: number | null = null;
        let docDateIso: string | null = null;
        let docDateDisplay: string | null = null;

        if (hasInvoice) {
          if (!distRow.active_load_id) {
            throw new Error('NO_ACTIVE_CATALOG');
          }
          const missing = purchaseRows.some((r) => r.has_price !== 1 || r.unit_price_bs_cents === null);
          if (missing) {
            throw new Error('MISSING_PRICES');
          }
          const activeLoad = db
            .prepare('SELECT rate_cents, document_date_iso, document_date_display FROM pdf_loads WHERE id = ? AND distributor_id = ?')
            .get(distRow.active_load_id, dist) as {
            rate_cents: number;
            document_date_iso: string | null;
            document_date_display: string | null;
          };
          rateCents = activeLoad.rate_cents;
          if (dist === 'fc') {
            docDateIso = activeLoad.document_date_iso;
            docDateDisplay = activeLoad.document_date_display;
          }
        }

        // §21 Orden alfabético independiente por sección capturada
        const invoiceLines: DocumentSnapshotLine[] = purchaseRows
          .map((r) => {
            const name = (r.cat_pdf_name || r.fallback_name).toUpperCase();
            const lineAmount = calcLineAmountBsCents(r.unit_price_bs_cents!, r.quantity);
            return {
              order: 0,
              name,
              quantity: r.quantity,
              variant: r.variant ?? (dist === 'fc' ? 'box' : 'price2'),
              docQuantity: r.doc_quantity,
              docUnit: r.doc_unit,
              currencyTag: r.currency_tag,
              unitPriceBsCents: r.unit_price_bs_cents!,
              unitPriceUsdCents: r.unit_price_usd_cents,
              lineAmountBsCents: lineAmount,
              includedInTotal: r.currency_tag !== 'USD',
            };
          })
          .sort((a, b) => a.name.localeCompare(b.name, 'es'))
          .map((l, idx) => ({...l, order: idx + 1}));

        const totalBsCents = hasInvoice
          ? invoiceLines.reduce((acc, l) => acc + (l.includedInTotal ? (l.lineAmountBsCents ?? 0) : 0), 0)
          : null;

        const constanciaLines: DocumentSnapshotLine[] = consultRows
          .map((r) => {
            const name =
              r.shop_item_id && r.shop_is_removed === 0 && r.shop_custom_name
                ? r.shop_custom_name.toUpperCase()
                : (r.manual_name || r.fallback_name).toUpperCase();
            return {
              order: 0,
              name,
              quantity: r.quantity,
            };
          })
          .sort((a, b) => a.name.localeCompare(b.name, 'es'))
          .map((l, idx) => ({...l, order: idx + 1}));

        const finalizedAt = new Date().toISOString();
        const docId = crypto.randomUUID();
        const code = generateDocumentCode(dist);

        db.prepare(`
          INSERT INTO documents (
            id, code, list_id, distributor_id, list_name, list_type,
            has_invoice, has_constancia, finalized_at, finalized_by_email,
            rate_cents, document_date_iso, document_date_display, total_bs_cents,
            invoice_lines_json, constancia_lines_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          docId,
          code,
          listId,
          dist,
          list.name,
          list.type,
          hasInvoice ? 1 : 0,
          hasConstancia ? 1 : 0,
          finalizedAt,
          req.authUser!.email,
          rateCents,
          docDateIso,
          docDateDisplay,
          totalBsCents,
          JSON.stringify(invoiceLines),
          JSON.stringify(constanciaLines)
        );

        db.prepare(`
          INSERT INTO finalizations (id, list_id, distributor_id, document_id, finalized_at, finalized_by_email)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(crypto.randomUUID(), listId, dist, docId, finalizedAt, req.authUser!.email);

        db.prepare(
          "UPDATE lists SET status = 'finalized', finalized_at = ?, catalog_changed_notice = 0, version = version + 1 WHERE id = ? AND distributor_id = ?"
        ).run(finalizedAt, listId, dist);

        const savedDoc = db
          .prepare('SELECT * FROM documents WHERE id = ?')
          .get(docId) as Parameters<typeof buildDocumentDTO>[0];
        return {document: buildDocumentDTO(savedDoc), alreadyFinalized: false};
      });

      res.json(outcome);
    } catch (err) {
      const m = err instanceof Error ? err.message : '';
      if (m === 'EMPTY_LIST') {
        res.status(400).json({error: 'Añade al menos un producto para finalizar.'});
      } else if (m === 'MISSING_PRICES') {
        res.status(400).json({
          error: 'Hay productos sin precio en la sección de compra. Quítalos o muévelos a la sección de consulta para poder finalizar.',
        });
      } else if (m === 'LIST_CHANGED') {
        res.status(409).json({
          error: 'Otro usuario modificó esta lista mientras confirmabas el cierre. Revisa los nuevos totales antes de finalizar.',
          code: 'VERSION_CONFLICT',
          list: computeListDetail(dist, listId),
        });
      } else if (m === 'CATALOG_CHANGED') {
        res.status(409).json({
          error: 'El catálogo vigente cambió mientras confirmabas el cierre. Revisa los precios actualizados y vuelve a confirmar.',
          code: 'CATALOG_CHANGED',
          list: computeListDetail(dist, listId),
        });
      } else if (m === 'NO_ACTIVE_CATALOG') {
        res.status(400).json({error: 'No hay catálogo vigente para finalizar la compra.'});
      } else if (m === 'NOT_FOUND') {
        res.status(404).json({error: 'La lista no existe o fue eliminada.', code: 'LIST_NOT_FOUND'});
      } else {
        res.status(500).json({error: 'No se pudo finalizar la lista.'});
      }
    }
  });

  // ========================
  // DOCUMENTOS Y PDF DESDE SNAPSHOT (§22)
  // ========================
  router.get('/api/d/:dist/documents', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM documents WHERE distributor_id = ? ORDER BY finalized_at DESC LIMIT 200')
      .all(dist) as Array<Parameters<typeof buildDocumentDTO>[0]>;
    res.json({documents: rows.map(buildDocumentDTO)});
  });

  router.get('/api/d/:dist/documents/:docId', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const docId = getParamStr(req.params.docId);
    const db = getDb();
    const row = db
      .prepare('SELECT * FROM documents WHERE id = ? AND distributor_id = ?')
      .get(docId, dist) as Parameters<typeof buildDocumentDTO>[0] | undefined;
    if (!row) {
      res.status(404).json({error: 'Documento no encontrado.'});
      return;
    }
    res.json({document: buildDocumentDTO(row)});
  });

  router.get('/api/d/:dist/documents/:docId/pdf', (req: Request, res: Response) => {
    const dist = parseDistributor(req.params.dist)!;
    const docId = getParamStr(req.params.docId);
    const db = getDb();
    const row = db
      .prepare('SELECT * FROM documents WHERE id = ? AND distributor_id = ?')
      .get(docId, dist) as Parameters<typeof buildDocumentDTO>[0] | undefined;
    if (!row) {
      res.status(404).json({error: 'Documento no encontrado.'});
      return;
    }
    try {
      const dto = buildDocumentDTO(row);
      const pdfBuf = generateDocumentPdf(dto);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${dto.code}.pdf"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(pdfBuf);
    } catch {
      res.status(500).json({error: 'No se pudo generar el PDF. Intenta descargar nuevamente.'});
    }
  });

  return router;
}
