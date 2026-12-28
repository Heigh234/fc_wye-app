// Tipos compartidos entre cliente y servidor (sin enums, unions estrictas)

export type DistributorId = 'fc' | 'wye';

export type WyeVariantKey = 'retail' | 'price2' | 'price3';
export type PurchaseVariantKey = 'box' | WyeVariantKey;
export type CurrencyTag = 'VES' | 'USD';

export type ListType = 'purchase' | 'consultation' | 'linked';
export type ListStatus = 'open' | 'finalized';
export type ListSection = 'purchase' | 'consultation';

export type PdfLoadStatus = 'pending' | 'awaiting_confirmation' | 'applied' | 'not_applied' | 'failed';

export interface DistributorInfo {
  id: DistributorId;
  name: string;
  shortName: string;
  activeLoadId: string | null;
  activeLoadDate: string | null; // yyyy-mm-dd solo FC; null en W&E
  activeLoadDateDisplay: string | null; // dd/mm/aaaa solo FC; null en W&E
  activeRateCents: number | null;
  activeProductCount: number;
  stateVersion: number;
}

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  isOwner: boolean;
}

export interface AuthorizedEmailRecord {
  email: string;
  isOwner: boolean;
  authorizedBy: string;
  authorizedAt: string;
  hasPassword: boolean;
}

export interface PdfLoadRecord {
  id: string;
  distributorId: DistributorId;
  originalFilename: string;
  sha256: string;
  uploadedByEmail: string;
  uploadedAt: string;
  status: PdfLoadStatus;
  resultMessage: string | null;
  documentDateIso: string | null; // null siempre en W&E
  documentDateDisplay: string | null; // null siempre en W&E
  rateCents: number | null;
  productCount: number;
  isActive: boolean;
  confirmationReason: 'same_date' | 'older_date' | null;
}

export interface PriceComparison {
  status: 'up' | 'down' | 'same' | 'none' | 'presentation_changed';
  prevBsCents: number | null;
  prevQuantity?: number | null;
  currQuantity?: number | null;
}

export interface FcCatalogItem {
  distributorId: 'fc';
  identityId: string;
  normalizedName: string;
  pdfName: string;
  displayName: string;
  boxPriceBsCents: number;
  comparison: PriceComparison;
  inShop: boolean;
  shopItemId: string | null;
  shopUnits: number | null;
  shopTiers: Array<{id: string; pctBps: number}>;
}

export interface WyeVariantData {
  usdCents: number;
  bsCents: number;
  quantity: number | null; // null en DETAL
  sourceUnit: string | null;
  comparison: PriceComparison;
  shopUnits: number | null;
  shopPctBps: number;
}

export interface WyeCatalogItem {
  distributorId: 'wye';
  identityId: string;
  normalizedName: string;
  sourceName: string; // siempre mayúsculas
  category: string;
  discountBps: number; // informativo
  retail: WyeVariantData;
  price2: WyeVariantData;
  price3: WyeVariantData;
  inShop: boolean;
  shopItemId: string | null;
}

export type CatalogItem = FcCatalogItem | WyeCatalogItem;

export interface ShopFieldFc {
  id: string;
  pctBps: number;
  position: number;
}

export interface ShopFieldWye {
  variant: WyeVariantKey;
  units: number | null;
  pctBps: number;
}

export interface ShopItemDTO {
  id: string;
  distributorId: DistributorId;
  identityId: string;
  normalizedName: string;
  customName: string; // mayúsculas
  documentName: string | null; // pdfName o sourceName vigente; null si sin precio
  lastKnownName: string;
  position: number;
  version: number;
  hasPrice: boolean;
  // FC
  fcUnits: number | null;
  fcBoxPriceBsCents: number | null;
  fcTiers: ShopFieldFc[];
  // W&E
  wyeCategory: string | null;
  wyeDiscountBps: number | null;
  wyeVariants: Record<WyeVariantKey, {
    usdCents: number | null;
    bsCents: number | null;
    docQuantity: number | null;
    docUnit: string | null;
    units: number | null;
    pctBps: number;
    version: number;
  }> | null;
}

export interface ListSummaryDTO {
  id: string;
  distributorId: DistributorId;
  name: string;
  type: ListType;
  status: ListStatus;
  version: number;
  createdAt: string;
  finalizedAt: string | null;
  purchaseLineCount: number;
  purchaseUsdCount: number;
  purchaseTotalBsCents: number;
  consultationLineCount: number;
  hasMissingPrice: boolean;
  documentId: string | null;
}

export interface ListItemDTO {
  id: string;
  listId: string;
  distributorId: DistributorId;
  section: ListSection;
  identityId: string | null;
  shopItemId: string | null;
  displayName: string; // compra -> pdfName/sourceName; consulta -> nombre Mi Tienda o manual/respaldo
  isManual: boolean;
  quantity: number;
  position: number;
  currencyTag: CurrencyTag;
  variant: PurchaseVariantKey | null;
  hasPrice: boolean;
  unitPriceBsCents: number | null;
  unitPriceUsdCents: number | null; // solo W&E documental
  docQuantity: number | null; // solo W&E Precio 2/3
  docUnit: string | null;
  lineTotalBsCents: number | null;
  inConsultationDuplicate?: boolean;
}

export interface ListDetailDTO extends ListSummaryDTO {
  activeCatalogLoadId: string | null;
  purchaseItems: ListItemDTO[];
  consultationItems: ListItemDTO[];
  catalogChangedNotice: boolean;
}

export interface DocumentSnapshotLine {
  order: number;
  name: string;
  quantity: number;
  // Solo factura (compra)
  variant?: PurchaseVariantKey;
  docQuantity?: number | null;
  docUnit?: string | null;
  currencyTag?: CurrencyTag;
  unitPriceBsCents?: number;
  unitPriceUsdCents?: number | null;
  lineAmountBsCents?: number;
  includedInTotal?: boolean;
}

export interface FinalDocumentDTO {
  id: string;
  code: string;
  listId: string;
  distributorId: DistributorId;
  distributorName: string;
  listName: string;
  listType: ListType;
  hasInvoice: boolean;
  hasConstancia: boolean;
  finalizedAt: string;
  finalizedByEmail: string;
  rateCents: number | null;
  documentDateIso: string | null; // null en W&E
  documentDateDisplay: string | null; // null en W&E
  totalBsCents: number | null;
  invoiceLines: DocumentSnapshotLine[];
  constanciaLines: DocumentSnapshotLine[];
}

export const DISTRIBUTOR_LABELS: Record<DistributorId, {name: string; shortName: string; themeColor: string}> = {
  fc: {
    name: 'Bodega FC',
    shortName: 'FC',
    themeColor: '#2D6A4F',
  },
  wye: {
    name: 'La Mano de Dios - W&E',
    shortName: 'W&E',
    themeColor: '#111111',
  },
};

export const VARIANT_LABELS: Record<PurchaseVariantKey, string> = {
  box: 'Caja',
  retail: 'DETAL',
  price2: 'Precio 2',
  price3: 'Precio 3',
};
