import {normalizeForSearch} from '../../shared/normalize.ts';
import type {CatalogItem, DistributorId} from '../../shared/types.ts';

export interface CatalogLoadInfo {
  id: string;
  originalFilename: string;
  uploadedAt: string;
  documentDateIso: string | null;
  documentDateDisplay: string | null;
  rateCents: number;
  productCount: number;
  hasPrevious: boolean;
}

export interface CatalogMemoryEntry {
  etag: string | null;
  load: CatalogLoadInfo | null;
  categories: string[];
  items: CatalogItem[];
  searchTexts: Map<string, string> | null;
}

const catalogCache = new Map<DistributorId, CatalogMemoryEntry>();

export function buildCatalogSearchTexts(items: CatalogItem[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const item of items) {
    const raw =
      item.distributorId === 'wye'
        ? `${item.sourceName} ${item.normalizedName} ${item.category}`
        : `${item.pdfName} ${item.normalizedName}`;
    map.set(item.identityId, normalizeForSearch(raw));
  }
  return map;
}

export function getCachedCatalog(distributorId: DistributorId): CatalogMemoryEntry | null {
  return catalogCache.get(distributorId) ?? null;
}

export function setCachedCatalog(distributorId: DistributorId, entry: CatalogMemoryEntry): void {
  catalogCache.set(distributorId, entry);
}

export function setCachedCatalogSearchTexts(
  distributorId: DistributorId,
  items: CatalogItem[],
  searchTexts: Map<string, string>
): void {
  const existing = catalogCache.get(distributorId);
  if (!existing || existing.items !== items) return;
  catalogCache.set(distributorId, {...existing, searchTexts});
}

export function getOrBuildCatalogSearchTexts(
  distributorId: DistributorId,
  items: CatalogItem[]
): Map<string, string> {
  const existing = catalogCache.get(distributorId);
  if (existing && existing.items === items && existing.searchTexts) {
    return existing.searchTexts;
  }
  const built = buildCatalogSearchTexts(items);
  if (existing && existing.items === items) {
    catalogCache.set(distributorId, {...existing, searchTexts: built});
  }
  return built;
}

export function markCatalogItemInShop(distributorId: DistributorId, identityId: string): void {
  const existing = catalogCache.get(distributorId);
  if (!existing) return;
  catalogCache.set(distributorId, {
    ...existing,
    // Al agregar a Mi Tienda invalidamos el ETag local para que el próximo check traiga la versión real
    etag: null,
    items: existing.items.map((it) => (it.identityId === identityId ? {...it, inShop: true} : it)),
  });
}

export function clearCatalogCache(): void {
  catalogCache.clear();
}
