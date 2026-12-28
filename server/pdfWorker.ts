import fs from 'node:fs';
import type {DistributorId} from '../shared/types.ts';
import {applyParsedCatalogInTx, applyParsedCatalogTransaction} from './catalogService.ts';
import {getDb, resolvePrivatePdfPath, withImmediateTransaction} from './db.ts';
import {parseFcPdf, type FcParseResult} from './parsers/fcParser.ts';
import {parseWyePdf, type WyeParseResult} from './parsers/wyeParser.ts';

const WORKER_LEASE_MS = 2 * 60 * 1000; // 2 minutos con recuperación automática
let workerRunning = false;

/**
 * Libera bloqueos vencidos tras reinicios o interrupciones para no dejar
 * una distribuidora permanentemente ocupada (§9 y §29.6).
 */
export function recoverStalePdfJobs(): void {
  const db = getDb();
  const nowIso = new Date().toISOString();
  const stale = db
    .prepare(
      "SELECT id, distributor_id FROM pdf_loads WHERE status = 'pending' AND lock_expires_at IS NOT NULL AND lock_expires_at < ?"
    )
    .all(nowIso) as Array<{id: string; distributor_id: DistributorId}>;

  for (const job of stale) {
    db.prepare(
      "UPDATE pdf_loads SET status = 'failed', result_message = 'Procesamiento interrumpido; el catálogo anterior permanece intacto.', lock_expires_at = NULL WHERE id = ?"
    ).run(job.id);
  }
}

export function kickPdfWorker(): void {
  if (workerRunning) return;
  workerRunning = true;
  setImmediate(async () => {
    try {
      await processNextPendingJob();
    } finally {
      workerRunning = false;
      // Verificar si quedaron más trabajos pendientes (ej. otra distribuidora)
      const db = getDb();
      const more = db
        .prepare("SELECT id FROM pdf_loads WHERE status = 'pending' LIMIT 1")
        .get() as {id: string} | undefined;
      if (more) {
        kickPdfWorker();
      }
    }
  });
}

async function processNextPendingJob(): Promise<void> {
  const db = getDb();
  const now = new Date();
  const leaseUntil = new Date(now.getTime() + WORKER_LEASE_MS).toISOString();

  const job = db
    .prepare(
      "SELECT id, distributor_id, stored_filename, sha256 FROM pdf_loads WHERE status = 'pending' ORDER BY uploaded_at ASC LIMIT 1"
    )
    .get() as
    | {id: string; distributor_id: DistributorId; stored_filename: string; sha256: string}
    | undefined;

  if (!job) return;

  db.prepare('UPDATE pdf_loads SET lock_expires_at = ? WHERE id = ?').run(leaseUntil, job.id);

  try {
    const filePath = resolvePrivatePdfPath(job.distributor_id, job.stored_filename);
    if (!fs.existsSync(filePath)) {
      throw new Error('No se encontró el archivo PDF en el almacén privado.');
    }
    const bytes = new Uint8Array(fs.readFileSync(filePath));

    if (job.distributor_id === 'fc') {
      const parsed: FcParseResult = await parseFcPdf(bytes);
      const dist = db
        .prepare("SELECT active_load_id FROM distributors WHERE id = 'fc'")
        .get() as {active_load_id: string | null};

      if (dist.active_load_id) {
        const activeLoad = db
          .prepare('SELECT id, document_date_iso, sha256 FROM pdf_loads WHERE id = ?')
          .get(dist.active_load_id) as
          | {id: string; document_date_iso: string | null; sha256: string}
          | undefined;

        if (activeLoad && activeLoad.sha256 === job.sha256) {
          db.prepare(
            "UPDATE pdf_loads SET status = 'not_applied', result_message = 'Este PDF ya es el catálogo vigente.', lock_expires_at = NULL WHERE id = ?"
          ).run(job.id);
          return;
        }

        if (activeLoad && activeLoad.document_date_iso) {
          if (parsed.documentDateIso === activeLoad.document_date_iso) {
            withImmediateTransaction((tx) => {
              tx.prepare(`
                UPDATE pdf_loads
                SET status = 'not_applied',
                    parsed_payload_json = NULL,
                    confirmation_reason = NULL,
                    result_message = 'Sustituida por una carga posterior.'
                WHERE distributor_id = 'fc' AND status = 'awaiting_confirmation' AND id != ?
              `).run(job.id);
              tx.prepare(`
                UPDATE pdf_loads
                SET status = 'awaiting_confirmation',
                    confirmation_reason = 'same_date',
                    document_date_iso = ?,
                    document_date_display = ?,
                    rate_cents = ?,
                    product_count = ?,
                    parsed_payload_json = ?,
                    result_message = ?,
                    lock_expires_at = NULL
                WHERE id = ?
              `).run(
                parsed.documentDateIso,
                parsed.documentDateDisplay,
                parsed.rateCents,
                parsed.products.length,
                JSON.stringify(parsed),
                `Este PDF tiene la misma fecha documental (${parsed.documentDateDisplay}) que el catálogo vigente. Confirma si deseas reemplazarlo.`,
                job.id
              );
            });
            return;
          }

          if (parsed.documentDateIso < activeLoad.document_date_iso) {
            withImmediateTransaction((tx) => {
              tx.prepare(`
                UPDATE pdf_loads
                SET status = 'not_applied',
                    parsed_payload_json = NULL,
                    confirmation_reason = NULL,
                    result_message = 'Sustituida por una carga posterior.'
                WHERE distributor_id = 'fc' AND status = 'awaiting_confirmation' AND id != ?
              `).run(job.id);
              tx.prepare(`
                UPDATE pdf_loads
                SET status = 'awaiting_confirmation',
                    confirmation_reason = 'older_date',
                    document_date_iso = ?,
                    document_date_display = ?,
                    rate_cents = ?,
                    product_count = ?,
                    parsed_payload_json = ?,
                    result_message = ?,
                    lock_expires_at = NULL
                WHERE id = ?
              `).run(
                parsed.documentDateIso,
                parsed.documentDateDisplay,
                parsed.rateCents,
                parsed.products.length,
                JSON.stringify(parsed),
                `Este PDF tiene una fecha anterior (${parsed.documentDateDisplay}) al catálogo vigente. Confirma si deseas reemplazar el catálogo por uno anterior.`,
                job.id
              );
            });
            return;
          }
        }
      }

      applyParsedCatalogTransaction({loadId: job.id, distributorId: 'fc', parsed});
    } else {
      // W&E: no compara fechas documentales (§9 y §11)
      const parsed: WyeParseResult = await parseWyePdf(bytes);
      const dist = db
        .prepare("SELECT active_load_id FROM distributors WHERE id = 'wye'")
        .get() as {active_load_id: string | null};
      if (dist.active_load_id) {
        const activeLoad = db
          .prepare('SELECT sha256 FROM pdf_loads WHERE id = ?')
          .get(dist.active_load_id) as {sha256: string} | undefined;
        if (activeLoad && activeLoad.sha256 === job.sha256) {
          db.prepare(
            "UPDATE pdf_loads SET status = 'not_applied', result_message = 'Este PDF ya es el catálogo vigente.', lock_expires_at = NULL WHERE id = ?"
          ).run(job.id);
          return;
        }
      }
      applyParsedCatalogTransaction({loadId: job.id, distributorId: 'wye', parsed});
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    db.prepare(
      "UPDATE pdf_loads SET status = 'failed', result_message = ?, parsed_payload_json = NULL, lock_expires_at = NULL WHERE id = ?"
    ).run(msg, job.id);
  }
}

export function confirmPendingReplacement(params: {
  loadId: string;
  distributorId: DistributorId;
  accept: boolean;
}): {status: 'applied' | 'not_applied'; message: string} {
  return withImmediateTransaction((db) => {
    const row = db
      .prepare(
        "SELECT id, distributor_id, status, parsed_payload_json, document_date_display FROM pdf_loads WHERE id = ? AND distributor_id = ?"
      )
      .get(params.loadId, params.distributorId) as
      | {
          id: string;
          distributor_id: DistributorId;
          status: string;
          parsed_payload_json: string | null;
          document_date_display: string | null;
        }
      | undefined;

    if (!row) {
      throw new Error('NOT_FOUND');
    }
    if (row.status !== 'awaiting_confirmation') {
      throw new Error('ALREADY_HANDLED');
    }

    if (!params.accept) {
      db.prepare(
        "UPDATE pdf_loads SET status = 'not_applied', result_message = 'Reemplazo cancelado por el usuario. Catálogo vigente sin cambios.', parsed_payload_json = NULL, confirmation_reason = NULL WHERE id = ? AND distributor_id = ?"
      ).run(row.id, row.distributor_id);
      return {status: 'not_applied', message: 'Reemplazo cancelado. Se mantuvo el catálogo vigente.'};
    }

    if (!row.parsed_payload_json) {
      throw new Error('MISSING_PAYLOAD');
    }

    const parsed = JSON.parse(row.parsed_payload_json) as FcParseResult | WyeParseResult;
    applyParsedCatalogInTx(db, {loadId: row.id, distributorId: row.distributor_id, parsed});
    return {
      status: 'applied',
      message: `Catálogo ${params.distributorId === 'fc' ? `FC (${row.document_date_display})` : 'W&E'} aplicado correctamente.`,
    };
  });
}
