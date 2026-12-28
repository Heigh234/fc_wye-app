import type {DatabaseSync} from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {DistributorId} from '../shared/types.ts';
import {getDb, resolvePrivatePdfPath, withImmediateTransaction} from './db.ts';
import {parseFcPdf, type FcParseResult} from './parsers/fcParser.ts';
import {parseWyePdf, type WyeParseResult} from './parsers/wyeParser.ts';
import {sha256Hex} from './security.ts';

/**
 * Aplica dentro de una transacción inmediata ya abierta un resultado parseado FC o W&E como carga vigente.
 */
export function applyParsedCatalogInTx(
  db: DatabaseSync,
  params: {
    loadId: string;
    distributorId: DistributorId;
    parsed: FcParseResult | WyeParseResult;
  }
): void {
  const {loadId, distributorId, parsed} = params;
  const nowIso = new Date().toISOString();

  {
    const loadRow = db
      .prepare('SELECT id, distributor_id, status FROM pdf_loads WHERE id = ? AND distributor_id = ?')
      .get(loadId, distributorId) as {id: string; distributor_id: string; status: string} | undefined;
    if (!loadRow) {
      throw new Error('Carga PDF no encontrada.');
    }

    const distRow = db
      .prepare('SELECT active_load_id, state_version FROM distributors WHERE id = ?')
      .get(distributorId) as {active_load_id: string | null; state_version: number};
    const previousActiveLoadId = distRow.active_load_id;

    // 1. Insertar o recuperar identidades de producto (estrictamente por distribuidora)
    const getIdentity = db.prepare(
      'SELECT id FROM product_identities WHERE distributor_id = ? AND normalized_name = ?'
    );
    const insertIdentity = db.prepare(
      'INSERT INTO product_identities (id, distributor_id, normalized_name, first_load_id, created_at) VALUES (?, ?, ?, ?, ?)'
    );

    // 2. Insertar entradas de catálogo para esta carga
    const insertFcEntry = db.prepare(`
      INSERT INTO catalog_entries (
        id, load_id, distributor_id, identity_id, pdf_name, display_name, box_price_bs_cents
      ) VALUES (?, ?, 'fc', ?, ?, ?, ?)
    `);

    const insertWyeEntry = db.prepare(`
      INSERT INTO catalog_entries (
        id, load_id, distributor_id, identity_id, pdf_name, display_name, category, discount_bps,
        retail_usd_cents, retail_bs_cents,
        price2_usd_cents, price2_bs_cents, price2_qty, price2_unit,
        price3_usd_cents, price3_bs_cents, price3_qty, price3_unit
      ) VALUES (?, ?, 'wye', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const newCatalogByIdentity = new Map<
      string,
      {
        pdfName: string;
        boxPriceBsCents?: number;
        retailUsdCents?: number;
        retailBsCents?: number;
        price2UsdCents?: number;
        price2BsCents?: number;
        price2Qty?: number;
        price2Unit?: string;
        price3UsdCents?: number;
        price3BsCents?: number;
        price3Qty?: number;
        price3Unit?: string;
      }
    >();

    if (distributorId === 'fc' && parsed.distributorId === 'fc') {
      for (const prod of parsed.products) {
        let idRow = getIdentity.get('fc', prod.sourceName) as {id: string} | undefined;
        if (!idRow) {
          const newId = crypto.randomUUID();
          insertIdentity.run(newId, 'fc', prod.sourceName, loadId, nowIso);
          idRow = {id: newId};
        }
        insertFcEntry.run(
          crypto.randomUUID(),
          loadId,
          idRow.id,
          prod.pdfName,
          prod.displayName,
          prod.boxPriceBsCents
        );
        newCatalogByIdentity.set(idRow.id, {
          pdfName: prod.pdfName,
          boxPriceBsCents: prod.boxPriceBsCents,
        });
      }

      db.prepare(`
        UPDATE pdf_loads
        SET status = 'applied',
            result_message = ?,
            document_date_iso = ?,
            document_date_display = ?,
            rate_cents = ?,
            product_count = ?,
            confirmation_reason = NULL,
            parsed_payload_json = NULL,
            lock_expires_at = NULL,
            previous_active_load_id = ?
        WHERE id = ? AND distributor_id = 'fc'
      `).run(
        `Catálogo aplicado correctamente (${parsed.products.length} productos, fecha ${parsed.documentDateDisplay}).`,
        parsed.documentDateIso,
        parsed.documentDateDisplay,
        parsed.rateCents,
        parsed.products.length,
        previousActiveLoadId,
        loadId
      );
    } else if (distributorId === 'wye' && parsed.distributorId === 'wye') {
      for (const prod of parsed.products) {
        let idRow = getIdentity.get('wye', prod.normalizedName) as {id: string} | undefined;
        if (!idRow) {
          const newId = crypto.randomUUID();
          insertIdentity.run(newId, 'wye', prod.normalizedName, loadId, nowIso);
          idRow = {id: newId};
        }
        insertWyeEntry.run(
          crypto.randomUUID(),
          loadId,
          idRow.id,
          prod.sourceName,
          prod.sourceName,
          prod.category,
          prod.discountBps,
          prod.retailPrice.usdCents,
          prod.retailPrice.bsCents,
          prod.price2.usdCents,
          prod.price2.bsCents,
          prod.price2.quantity,
          prod.price2.sourceUnit,
          prod.price3.usdCents,
          prod.price3.bsCents,
          prod.price3.quantity,
          prod.price3.sourceUnit
        );
        newCatalogByIdentity.set(idRow.id, {
          pdfName: prod.sourceName,
          retailUsdCents: prod.retailPrice.usdCents,
          retailBsCents: prod.retailPrice.bsCents,
          price2UsdCents: prod.price2.usdCents,
          price2BsCents: prod.price2.bsCents,
          price2Qty: prod.price2.quantity,
          price2Unit: prod.price2.sourceUnit,
          price3UsdCents: prod.price3.usdCents,
          price3BsCents: prod.price3.bsCents,
          price3Qty: prod.price3.quantity,
          price3Unit: prod.price3.sourceUnit,
        });
      }

      db.prepare(`
        UPDATE pdf_loads
        SET status = 'applied',
            result_message = ?,
            document_date_iso = NULL,
            document_date_display = NULL,
            rate_cents = ?,
            product_count = ?,
            confirmation_reason = NULL,
            parsed_payload_json = NULL,
            lock_expires_at = NULL,
            previous_active_load_id = ?
        WHERE id = ? AND distributor_id = 'wye'
      `).run(
        `Catálogo W&E aplicado correctamente (${parsed.products.length} productos).`,
        parsed.rateCents,
        parsed.products.length,
        previousActiveLoadId,
        loadId
      );
    } else {
      throw new Error('Inconsistencia entre distribuidora y resultado del parser.');
    }

    // 3. Actualizar último nombre conocido en Mi Tienda si existe la identidad
    const updateShopName = db.prepare(
      'UPDATE shop_items SET last_known_name = ? WHERE distributor_id = ? AND identity_id = ?'
    );
    for (const [identityId, data] of newCatalogByIdentity.entries()) {
      updateShopName.run(data.pdfName, distributorId, identityId);
    }

    // 4. §20 Actualizar compras abiertas de esta distribuidora
    const openLists = db
      .prepare("SELECT id FROM lists WHERE distributor_id = ? AND status = 'open'")
      .all(distributorId) as Array<{id: string}>;

    const getPurchaseItems = db.prepare(
      "SELECT id, identity_id, variant, fallback_name FROM list_items WHERE list_id = ? AND distributor_id = ? AND section = 'purchase'"
    );
    const updateFoundItem = db.prepare(`
      UPDATE list_items
      SET fallback_name = ?,
          unit_price_bs_cents = ?,
          unit_price_usd_cents = ?,
          doc_quantity = ?,
          doc_unit = ?,
          has_price = 1
      WHERE id = ? AND distributor_id = ?
    `);
    const markMissingItem = db.prepare(`
      UPDATE list_items
      SET unit_price_bs_cents = NULL,
          unit_price_usd_cents = NULL,
          doc_quantity = NULL,
          doc_unit = NULL,
          has_price = 0
      WHERE id = ? AND distributor_id = ?
    `);
    const markListChanged = db.prepare(
      'UPDATE lists SET last_synced_load_id = ?, catalog_changed_notice = ?, version = version + 1 WHERE id = ? AND distributor_id = ?'
    );

    for (const list of openLists) {
      const items = getPurchaseItems.all(list.id, distributorId) as Array<{
        id: string;
        identity_id: string | null;
        variant: string | null;
        fallback_name: string;
      }>;
      let changed = false;
      for (const item of items) {
        changed = true;
        if (!item.identity_id) {
          markMissingItem.run(item.id, distributorId);
          continue;
        }
        const entry = newCatalogByIdentity.get(item.identity_id);
        if (!entry) {
          markMissingItem.run(item.id, distributorId);
          continue;
        }
        if (distributorId === 'fc') {
          updateFoundItem.run(entry.pdfName, entry.boxPriceBsCents ?? null, null, null, null, item.id, 'fc');
        } else {
          if (item.variant === 'retail') {
            updateFoundItem.run(
              entry.pdfName,
              entry.retailBsCents ?? null,
              entry.retailUsdCents ?? null,
              null,
              null,
              item.id,
              'wye'
            );
          } else if (item.variant === 'price3') {
            updateFoundItem.run(
              entry.pdfName,
              entry.price3BsCents ?? null,
              entry.price3UsdCents ?? null,
              entry.price3Qty ?? null,
              entry.price3Unit ?? null,
              item.id,
              'wye'
            );
          } else {
            // price2 (default)
            updateFoundItem.run(
              entry.pdfName,
              entry.price2BsCents ?? null,
              entry.price2UsdCents ?? null,
              entry.price2Qty ?? null,
              entry.price2Unit ?? null,
              item.id,
              'wye'
            );
          }
        }
      }
      if (previousActiveLoadId) {
        markListChanged.run(loadId, changed ? 1 : 0, list.id, distributorId);
      } else {
        db.prepare('UPDATE lists SET last_synced_load_id = ? WHERE id = ? AND distributor_id = ?').run(
          loadId,
          list.id,
          distributorId
        );
      }
    }

    // 5. Cancelar cualquier confirmación pendiente previa de esta distribuidora
    db.prepare(`
      UPDATE pdf_loads
      SET status = 'not_applied',
          parsed_payload_json = NULL,
          confirmation_reason = NULL,
          result_message = 'Sustituida por una carga posterior.'
      WHERE distributor_id = ? AND status = 'awaiting_confirmation' AND id != ?
    `).run(distributorId, loadId);

    // 6. Promover carga vigente en la distribuidora
    db.prepare(
      'UPDATE distributors SET active_load_id = ?, state_version = state_version + 1 WHERE id = ?'
    ).run(loadId, distributorId);
  }
}

/**
 * Aplica de forma transaccional un resultado parseado FC o W&E como carga vigente,
 * actualiza las listas abiertas de compra de esa distribuidora y conserva el historial.
 */
export function applyParsedCatalogTransaction(params: {
  loadId: string;
  distributorId: DistributorId;
  parsed: FcParseResult | WyeParseResult;
}): void {
  withImmediateTransaction((db) => {
    applyParsedCatalogInTx(db, params);
  });
}

/**
 * Precarga los 2 PDF adjuntos al iniciar una base vacía (decisión confirmada por el usuario).
 */
export async function seedInitialCatalogsIfEmpty(): Promise<void> {
  const db = getDb();
  const fcState = db
    .prepare("SELECT active_load_id FROM distributors WHERE id = 'fc'")
    .get() as {active_load_id: string | null};
  const wyeState = db
    .prepare("SELECT active_load_id FROM distributors WHERE id = 'wye'")
    .get() as {active_load_id: string | null};

  const fcSamplePath = path.resolve(process.cwd(), 'public/assets/aistudio/FC_f9182bc5.pdf');
  const wyeSamplePath = path.resolve(process.cwd(), 'public/assets/aistudio/WyE_69d64c4b.pdf');

  if (!fcState.active_load_id && fs.existsSync(fcSamplePath)) {
    const existingCount = (
      db.prepare("SELECT COUNT(*) as c FROM pdf_loads WHERE distributor_id = 'fc'").get() as {c: number}
    ).c;
    if (existingCount === 0) {
      const bytes = new Uint8Array(fs.readFileSync(fcSamplePath));
      const sha = sha256Hex(bytes);
      const loadId = crypto.randomUUID();
      const storedFilename = `${loadId}.pdf`;
      fs.writeFileSync(resolvePrivatePdfPath('fc', storedFilename), bytes, {mode: 0o600});
      db.prepare(`
        INSERT INTO pdf_loads (
          id, distributor_id, original_filename, stored_filename, sha256,
          uploaded_by_email, uploaded_at, status, result_message
        ) VALUES (?, 'fc', ?, ?, ?, 'sistema@bodega.local', ?, 'pending', 'Precargando catálogo inicial FC...')
      `).run(loadId, 'FC_17-11-26.pdf', storedFilename, sha, new Date().toISOString());
      try {
        const parsed = await parseFcPdf(bytes);
        applyParsedCatalogTransaction({loadId, distributorId: 'fc', parsed});
        console.log(`[Seed] FC precargado: ${parsed.products.length} productos (fecha ${parsed.documentDateDisplay}, tasa ${parsed.rateCents / 100} Bs).`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        db.prepare("UPDATE pdf_loads SET status = 'failed', result_message = ? WHERE id = ?").run(msg, loadId);
        console.error('[Seed] Error precargando FC:', msg);
      }
    }
  }

  if (!wyeState.active_load_id && fs.existsSync(wyeSamplePath)) {
    const existingCount = (
      db.prepare("SELECT COUNT(*) as c FROM pdf_loads WHERE distributor_id = 'wye'").get() as {c: number}
    ).c;
    if (existingCount === 0) {
      const bytes = new Uint8Array(fs.readFileSync(wyeSamplePath));
      const sha = sha256Hex(bytes);
      const loadId = crypto.randomUUID();
      const storedFilename = `${loadId}.pdf`;
      fs.writeFileSync(resolvePrivatePdfPath('wye', storedFilename), bytes, {mode: 0o600});
      db.prepare(`
        INSERT INTO pdf_loads (
          id, distributor_id, original_filename, stored_filename, sha256,
          uploaded_by_email, uploaded_at, status, result_message
        ) VALUES (?, 'wye', ?, ?, ?, 'sistema@bodega.local', ?, 'pending', 'Precargando catálogo inicial W&E...')
      `).run(loadId, 'WyE_lista-de-precios.pdf', storedFilename, sha, new Date().toISOString());
      try {
        const parsed = await parseWyePdf(bytes);
        applyParsedCatalogTransaction({loadId, distributorId: 'wye', parsed});
        console.log(`[Seed] W&E precargado: ${parsed.products.length} productos (tasa ${parsed.rateCents / 100} Bs).`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        db.prepare("UPDATE pdf_loads SET status = 'failed', result_message = ? WHERE id = ?").run(msg, loadId);
        console.error('[Seed] Error precargando W&E:', msg);
      }
    }
  }
}
