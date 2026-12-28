import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';

const DATA_ROOT = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), 'data');

export const PRIVATE_PDF_DIR = path.join(DATA_ROOT, 'pdfs');
export const DB_PATH = path.join(DATA_ROOT, 'bodega.sqlite');

let dbInstance: DatabaseSync | null = null;

export function ensureStorageDirs(): void {
  for (const dir of [DATA_ROOT, PRIVATE_PDF_DIR, path.join(PRIVATE_PDF_DIR, 'fc'), path.join(PRIVATE_PDF_DIR, 'wye')]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, {recursive: true, mode: 0o700});
    }
  }
}

export function resolvePrivatePdfPath(distributorId: 'fc' | 'wye', storedFilename: string): string {
  const baseDir = path.resolve(PRIVATE_PDF_DIR, distributorId);
  const safeName = path.basename(storedFilename);
  const resolved = path.resolve(baseDir, safeName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Ruta de archivo no permitida.');
  }
  return resolved;
}

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  ensureStorageDirs();

  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA foreign_keys = ON;');

  migrate(db);
  dbInstance = db;
  return db;
}

export function withImmediateTransaction<T>(fn: (db: DatabaseSync) => T): T {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn(db);
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}

function migrate(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS authorized_emails (
      email TEXT PRIMARY KEY,
      is_owner INTEGER NOT NULL DEFAULT 0,
      authorized_by TEXT NOT NULL,
      authorized_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      is_owner INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS reset_codes (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_by_email TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS login_attempts (
      key TEXT PRIMARY KEY,
      count INTEGER NOT NULL,
      locked_until INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS distributors (
      id TEXT PRIMARY KEY CHECK (id IN ('fc', 'wye')),
      name TEXT NOT NULL,
      short_name TEXT NOT NULL,
      active_load_id TEXT,
      state_version INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS pdf_loads (
      id TEXT PRIMARY KEY,
      distributor_id TEXT NOT NULL CHECK (distributor_id IN ('fc', 'wye')),
      original_filename TEXT NOT NULL,
      stored_filename TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      uploaded_by_email TEXT NOT NULL,
      uploaded_at TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'awaiting_confirmation', 'applied', 'not_applied', 'failed')),
      result_message TEXT,
      document_date_iso TEXT,
      document_date_display TEXT,
      rate_cents INTEGER,
      product_count INTEGER NOT NULL DEFAULT 0,
      parsed_payload_json TEXT,
      confirmation_reason TEXT CHECK (confirmation_reason IN ('same_date', 'older_date') OR confirmation_reason IS NULL),
      lock_expires_at TEXT,
      previous_active_load_id TEXT,
      UNIQUE (id, distributor_id),
      FOREIGN KEY (distributor_id) REFERENCES distributors(id)
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_worker_per_dist
      ON pdf_loads(distributor_id)
      WHERE status = 'pending';

    CREATE INDEX IF NOT EXISTS idx_pdf_loads_dist_time
      ON pdf_loads(distributor_id, uploaded_at DESC);

    CREATE TABLE IF NOT EXISTS product_identities (
      id TEXT PRIMARY KEY,
      distributor_id TEXT NOT NULL CHECK (distributor_id IN ('fc', 'wye')),
      normalized_name TEXT NOT NULL,
      first_load_id TEXT,
      created_at TEXT NOT NULL,
      UNIQUE (distributor_id, normalized_name),
      UNIQUE (id, distributor_id),
      FOREIGN KEY (distributor_id) REFERENCES distributors(id)
    );

    CREATE TABLE IF NOT EXISTS catalog_entries (
      id TEXT PRIMARY KEY,
      load_id TEXT NOT NULL,
      distributor_id TEXT NOT NULL CHECK (distributor_id IN ('fc', 'wye')),
      identity_id TEXT NOT NULL,
      pdf_name TEXT NOT NULL,
      display_name TEXT NOT NULL,
      category TEXT,
      discount_bps INTEGER,
      box_price_bs_cents INTEGER,
      retail_usd_cents INTEGER,
      retail_bs_cents INTEGER,
      price2_usd_cents INTEGER,
      price2_bs_cents INTEGER,
      price2_qty INTEGER,
      price2_unit TEXT,
      price3_usd_cents INTEGER,
      price3_bs_cents INTEGER,
      price3_qty INTEGER,
      price3_unit TEXT,
      UNIQUE (load_id, identity_id),
      FOREIGN KEY (load_id, distributor_id) REFERENCES pdf_loads(id, distributor_id),
      FOREIGN KEY (identity_id, distributor_id) REFERENCES product_identities(id, distributor_id)
    );

    CREATE INDEX IF NOT EXISTS idx_catalog_entries_load
      ON catalog_entries(distributor_id, load_id);

    CREATE TABLE IF NOT EXISTS shop_items (
      id TEXT PRIMARY KEY,
      distributor_id TEXT NOT NULL CHECK (distributor_id IN ('fc', 'wye')),
      identity_id TEXT NOT NULL,
      custom_name TEXT NOT NULL,
      last_known_name TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      is_removed INTEGER NOT NULL DEFAULT 0,
      fc_units INTEGER CHECK (fc_units IS NULL OR fc_units > 0),
      version INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL,
      UNIQUE (distributor_id, identity_id),
      UNIQUE (id, distributor_id),
      FOREIGN KEY (identity_id, distributor_id) REFERENCES product_identities(id, distributor_id)
    );

    CREATE TABLE IF NOT EXISTS shop_fc_tiers (
      id TEXT PRIMARY KEY,
      shop_item_id TEXT NOT NULL,
      distributor_id TEXT NOT NULL CHECK (distributor_id = 'fc'),
      pct_bps INTEGER NOT NULL CHECK (pct_bps >= 0),
      position INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (shop_item_id, distributor_id) REFERENCES shop_items(id, distributor_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS shop_wye_fields (
      shop_item_id TEXT NOT NULL,
      distributor_id TEXT NOT NULL CHECK (distributor_id = 'wye'),
      variant TEXT NOT NULL CHECK (variant IN ('retail', 'price2', 'price3')),
      units INTEGER CHECK (units IS NULL OR units > 0),
      pct_bps INTEGER NOT NULL DEFAULT 0 CHECK (pct_bps >= 0),
      version INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (shop_item_id, variant),
      FOREIGN KEY (shop_item_id, distributor_id) REFERENCES shop_items(id, distributor_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS lists (
      id TEXT PRIMARY KEY,
      distributor_id TEXT NOT NULL CHECK (distributor_id IN ('fc', 'wye')),
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('purchase', 'consultation', 'linked')),
      status TEXT NOT NULL CHECK (status IN ('open', 'finalized')),
      version INTEGER NOT NULL DEFAULT 1,
      last_synced_load_id TEXT,
      catalog_changed_notice INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      finalized_at TEXT,
      UNIQUE (id, distributor_id),
      FOREIGN KEY (distributor_id) REFERENCES distributors(id)
    );

    CREATE INDEX IF NOT EXISTS idx_lists_dist_status
      ON lists(distributor_id, status, created_at DESC);

    CREATE TABLE IF NOT EXISTS list_items (
      id TEXT PRIMARY KEY,
      list_id TEXT NOT NULL,
      distributor_id TEXT NOT NULL CHECK (distributor_id IN ('fc', 'wye')),
      section TEXT NOT NULL CHECK (section IN ('purchase', 'consultation')),
      identity_id TEXT,
      shop_item_id TEXT,
      manual_name TEXT,
      fallback_name TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      position INTEGER NOT NULL DEFAULT 0,
      currency_tag TEXT NOT NULL DEFAULT 'VES' CHECK (currency_tag IN ('VES', 'USD')),
      variant TEXT CHECK (variant IN ('box', 'retail', 'price2', 'price3') OR variant IS NULL),
      unit_price_bs_cents INTEGER,
      unit_price_usd_cents INTEGER,
      doc_quantity INTEGER,
      doc_unit TEXT,
      has_price INTEGER NOT NULL DEFAULT 1,
      FOREIGN KEY (list_id, distributor_id) REFERENCES lists(id, distributor_id) ON DELETE CASCADE,
      FOREIGN KEY (identity_id, distributor_id) REFERENCES product_identities(id, distributor_id),
      FOREIGN KEY (shop_item_id, distributor_id) REFERENCES shop_items(id, distributor_id)
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_purchase_identity
      ON list_items(list_id, identity_id)
      WHERE section = 'purchase' AND identity_id IS NOT NULL;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_consult_shop
      ON list_items(list_id, shop_item_id)
      WHERE section = 'consultation' AND shop_item_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      list_id TEXT NOT NULL UNIQUE,
      distributor_id TEXT NOT NULL CHECK (distributor_id IN ('fc', 'wye')),
      list_name TEXT NOT NULL,
      list_type TEXT NOT NULL,
      has_invoice INTEGER NOT NULL,
      has_constancia INTEGER NOT NULL,
      finalized_at TEXT NOT NULL,
      finalized_by_email TEXT NOT NULL,
      rate_cents INTEGER,
      document_date_iso TEXT,
      document_date_display TEXT,
      total_bs_cents INTEGER,
      invoice_lines_json TEXT NOT NULL,
      constancia_lines_json TEXT NOT NULL,
      UNIQUE (id, distributor_id),
      FOREIGN KEY (list_id, distributor_id) REFERENCES lists(id, distributor_id)
    );

    CREATE TABLE IF NOT EXISTS finalizations (
      id TEXT PRIMARY KEY,
      list_id TEXT NOT NULL UNIQUE,
      distributor_id TEXT NOT NULL CHECK (distributor_id IN ('fc', 'wye')),
      document_id TEXT NOT NULL UNIQUE,
      finalized_at TEXT NOT NULL,
      finalized_by_email TEXT NOT NULL,
      FOREIGN KEY (list_id, distributor_id) REFERENCES lists(id, distributor_id),
      FOREIGN KEY (document_id, distributor_id) REFERENCES documents(id, distributor_id)
    );

    INSERT OR IGNORE INTO distributors (id, name, short_name, active_load_id, state_version)
    VALUES
      ('fc', 'Bodega FC', 'FC', NULL, 1),
      ('wye', 'La Mano de Dios - W&E', 'W&E', NULL, 1);
  `);

  // Migración idempotente: version independiente por variante W&E
  const wyeCols = db.prepare('PRAGMA table_info(shop_wye_fields)').all() as Array<{name: string}>;
  if (!wyeCols.some((c) => c.name === 'version')) {
    db.exec('ALTER TABLE shop_wye_fields ADD COLUMN version INTEGER NOT NULL DEFAULT 1;');
  }

  // Migración idempotente: asegurar como máximo una confirmación PDF pendiente por distribuidora
  db.exec(`
    UPDATE pdf_loads
    SET status = 'not_applied',
        parsed_payload_json = NULL,
        confirmation_reason = NULL,
        result_message = 'Sustituida por una carga posterior.'
    WHERE status = 'awaiting_confirmation'
      AND id NOT IN (
        SELECT id FROM (
          SELECT id, ROW_NUMBER() OVER (PARTITION BY distributor_id ORDER BY uploaded_at DESC, rowid DESC) as rn
          FROM pdf_loads
          WHERE status = 'awaiting_confirmation'
        ) WHERE rn = 1
      );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_one_awaiting_confirmation_per_dist
      ON pdf_loads(distributor_id)
      WHERE status = 'awaiting_confirmation';
  `);
}
