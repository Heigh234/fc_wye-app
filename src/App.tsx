import React, {Suspense, lazy, useCallback, useEffect, useState} from 'react';
import {
  ChevronDown,
  ClipboardList,
  FileUp,
  History,
  LogOut,
  Menu,
  ShieldCheck,
  ShoppingCart,
  Store,
  X,
} from 'lucide-react';
import {
  DISTRIBUTOR_LABELS,
  type AuthUser,
  type DistributorId,
  type DistributorInfo,
  type FinalDocumentDTO,
} from '../shared/types.ts';
import {AuthScreen} from './components/auth/AuthScreen.tsx';
import {CatalogView} from './components/catalog/CatalogView.tsx';
import type {ProductForPurchase} from './components/lists/AddPurchaseSheet.tsx';
import {DistributorSheet} from './components/shell/DistributorSheet.tsx';
import {OfflineBanner} from './components/ui/OfflineBanner.tsx';
import {PWAInstallButton} from './components/ui/PWAInstallButton.tsx';
import {Toast, type ToastMessage} from './components/ui/Toast.tsx';
import {apiRequest, setAuthListener, setConnectionListener} from './lib/api.ts';
import {clearCatalogCache} from './lib/catalogCache.ts';
import {getSavedDistributor, saveDistributor} from './lib/prefs.ts';

const AccessAdminView = lazy(() =>
  import('./components/admin/AccessAdminView.tsx').then((m) => ({default: m.AccessAdminView}))
);
const DocumentViewer = lazy(() =>
  import('./components/documents/DocumentViewer.tsx').then((m) => ({default: m.DocumentViewer}))
);
const AddPurchaseSheet = lazy(() =>
  import('./components/lists/AddPurchaseSheet.tsx').then((m) => ({default: m.AddPurchaseSheet}))
);
const ListDetailView = lazy(() =>
  import('./components/lists/ListDetailView.tsx').then((m) => ({default: m.ListDetailView}))
);
const HistoryView = lazy(() =>
  import('./components/pdf/HistoryView.tsx').then((m) => ({default: m.HistoryView}))
);
const ListsView = lazy(() =>
  import('./components/lists/ListsView.tsx').then((m) => ({default: m.ListsView}))
);
const MyShopView = lazy(() =>
  import('./components/shop/MyShopView.tsx').then((m) => ({default: m.MyShopView}))
);
const UploadPdfModal = lazy(() =>
  import('./components/pdf/UploadPdfModal.tsx').then((m) => ({default: m.UploadPdfModal}))
);

function ViewLoadingFallback() {
  return (
    <div className="py-16 flex flex-col items-center justify-center gap-2 text-center">
      <div className="w-7 h-7 rounded-full border-2 border-[var(--border)] border-t-[var(--primary)] animate-spin" />
      <p className="text-xs text-[var(--muted-fg)]">Cargando vista...</p>
    </div>
  );
}

type MainTab = 'shop' | 'catalog' | 'lists';
type SecondaryView = 'none' | 'history' | 'access' | 'document';

export default function App() {
  const [authLoading, setAuthLoading] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [needsOwnerSetup, setNeedsOwnerSetup] = useState(false);
  const [unauthorized, setUnauthorized] = useState(false);
  const [unauthorizedEmail, setUnauthorizedEmail] = useState<string | null>(null);
  const [serverUnreachable, setServerUnreachable] = useState(false);

  const [distributorId, setDistributorId] = useState<DistributorId>(() => getSavedDistributor());
  const [distributors, setDistributors] = useState<DistributorInfo[]>([]);
  const [activeTab, setActiveTab] = useState<MainTab>('catalog');
  const [secondaryView, setSecondaryView] = useState<SecondaryView>('none');
  const [activeListId, setActiveListId] = useState<string | null>(null);
  const [activeDocument, setActiveDocument] = useState<FinalDocumentDTO | null>(null);

  const [showDistSheet, setShowDistSheet] = useState(false);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [showMenuDrawer, setShowMenuDrawer] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [purchaseTarget, setPurchaseTarget] = useState<ProductForPurchase | null>(null);

  const [refreshTick, setRefreshTick] = useState(0);
  const shopRefreshRef = React.useRef<(() => void) | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const notify = useCallback((text: string, tone: 'success' | 'error' | 'info') => {
    setToast({id: Date.now() + Math.random(), text, tone});
  }, []);

  const handleOpenUpload = useCallback(() => setShowUploadModal(true), []);
  const handleAddToList = useCallback((p: ProductForPurchase) => setPurchaseTarget(p), []);
  const handleAddedToShop = useCallback((msg: string) => notify(msg, 'success'), [notify]);

  // Aplicar tema de la distribuidora activa y theme-color de la PWA (§5)
  useEffect(() => {
    document.documentElement.setAttribute('data-distributor', distributorId);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', DISTRIBUTOR_LABELS[distributorId].themeColor);
    }
  }, [distributorId]);

  const checkSession = useCallback(async () => {
    setAuthLoading(true);
    try {
      const data = await apiRequest<{
        authenticated: boolean;
        needsOwnerSetup: boolean;
        unauthorized: boolean;
        email?: string;
        user: AuthUser | null;
      }>('/api/auth/session');
      setNeedsOwnerSetup(data.needsOwnerSetup);
      setUnauthorized(data.unauthorized);
      setUnauthorizedEmail(data.email ?? null);
      setUser(data.authenticated ? data.user : null);
    } catch {
      setServerUnreachable(true);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const fetchDistributors = useCallback(async () => {
    try {
      const data = await apiRequest<{distributors: DistributorInfo[]}>('/api/distributors');
      setDistributors(data.distributors);
    } catch {
      // handled by listener
    }
  }, []);

  useEffect(() => {
    setAuthListener((code) => {
      clearCatalogCache();
      if (code === 'UNAUTHORIZED_EMAIL') {
        setUnauthorized(true);
        setUser(null);
      } else {
        setUser(null);
      }
    });
    setConnectionListener((off) => setServerUnreachable(off));
    let cancelled = false;
    apiRequest<{
      authenticated: boolean;
      needsOwnerSetup: boolean;
      unauthorized: boolean;
      email?: string;
      user: AuthUser | null;
    }>('/api/auth/session')
      .then((data) => {
        if (cancelled) return;
        setNeedsOwnerSetup(data.needsOwnerSetup);
        setUnauthorized(data.unauthorized);
        setUnauthorizedEmail(data.email ?? null);
        setUser(data.authenticated ? data.user : null);
      })
      .catch(() => {
        if (!cancelled) setServerUnreachable(true);
      })
      .finally(() => {
        if (!cancelled) setAuthLoading(false);
      });
    return () => {
      cancelled = true;
      setAuthListener(null);
      setConnectionListener(null);
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    apiRequest<{distributors: DistributorInfo[]}>('/api/distributors')
      .then((data) => {
        if (!cancelled) setDistributors(data.distributors);
      })
      .catch(() => {
        // handled by listener
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  // §4 Cambiar de distribuidora renueva contexto y cierra modales/detalles dependientes
  const handleSwitchDistributor = (next: DistributorId) => {
    if (uploadBusy) {
      notify('Espera a que termine la subida de PDF en curso.', 'info');
      return;
    }
    setDistributorId(next);
    saveDistributor(next);
    setActiveListId(null);
    setActiveDocument(null);
    setPurchaseTarget(null);
    setShowUploadModal(false);
    if (secondaryView === 'document') {
      setSecondaryView('none');
    }
    setRefreshTick((t) => t + 1);
    fetchDistributors();
  };

  const handleLogout = async () => {
    await apiRequest('/api/auth/logout', {method: 'POST'}).catch(() => {});
    clearCatalogCache();
    setUser(null);
    setUnauthorized(false);
    setUnauthorizedEmail(null);
    setActiveListId(null);
    setActiveDocument(null);
    setSecondaryView('none');
    setShowMenuDrawer(false);
  };

  const handleOpenTab = (tab: MainTab) => {
    setActiveTab(tab);
    setSecondaryView('none');
    setActiveDocument(null);
    if (tab !== 'lists') {
      setActiveListId(null);
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-dvh bg-[var(--bg)] flex items-center justify-center p-6">
        <div className="space-y-2 text-center">
          <div className="w-8 h-8 rounded-full border-2 border-[var(--border)] border-t-[var(--primary)] animate-spin mx-auto" />
          <p className="text-sm text-[var(--muted-fg)]">Cargando Bodega FC + W&amp;E...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <OfflineBanner serverUnreachable={serverUnreachable} onRetry={checkSession} />
        <AuthScreen
          needsOwnerSetup={needsOwnerSetup}
          unauthorized={unauthorized}
          unauthorizedEmail={unauthorizedEmail}
          onAuthenticated={(u) => {
            setUser(u);
            setNeedsOwnerSetup(false);
            setUnauthorized(false);
            setRefreshTick((t) => t + 1);
          }}
          onLogout={handleLogout}
        />
      </>
    );
  }

  const activeInfo = DISTRIBUTOR_LABELS[distributorId];

  const renderMainContent = () => {
    if (secondaryView === 'history') {
      return (
        <Suspense fallback={<ViewLoadingFallback />}>
          <HistoryView
            key={`${distributorId}:${refreshTick}`}
            distributorId={distributorId}
            onNotify={notify}
            onOpenUpload={() => setShowUploadModal(true)}
          />
        </Suspense>
      );
    }
    if (secondaryView === 'access' && user.isOwner) {
      return (
        <Suspense fallback={<ViewLoadingFallback />}>
          <AccessAdminView onNotify={notify} />
        </Suspense>
      );
    }
    if (secondaryView === 'document' && activeDocument) {
      return (
        <Suspense fallback={<ViewLoadingFallback />}>
          <DocumentViewer
            doc={activeDocument}
            onBack={() => {
              setSecondaryView('none');
              setActiveDocument(null);
              setActiveTab('lists');
              setRefreshTick((t) => t + 1);
            }}
            onNotify={notify}
          />
        </Suspense>
      );
    }

    if (activeTab === 'shop') {
      return (
        <Suspense fallback={<ViewLoadingFallback />}>
          <MyShopView
            key={distributorId}
            distributorId={distributorId}
            refreshRef={shopRefreshRef}
            onGoToCatalog={() => handleOpenTab('catalog')}
            onAddToList={(p) => setPurchaseTarget(p)}
            onNotify={notify}
          />
        </Suspense>
      );
    }
    if (activeTab === 'lists') {
      if (activeListId) {
        return (
          <Suspense fallback={<ViewLoadingFallback />}>
            <ListDetailView
              key={`${distributorId}:${activeListId}:${refreshTick}`}
              distributorId={distributorId}
              listId={activeListId}
              onBack={() => {
                setActiveListId(null);
                setRefreshTick((t) => t + 1);
              }}
              onOpenDocument={(doc) => {
                setActiveDocument(doc);
                setSecondaryView('document');
              }}
              onSelectList={(id) => setActiveListId(id)}
              onNotify={notify}
            />
          </Suspense>
        );
      }
      return (
        <Suspense fallback={<ViewLoadingFallback />}>
          <ListsView
            key={`${distributorId}:${refreshTick}`}
            distributorId={distributorId}
            isOwner={user.isOwner}
            onSelectList={(id) => setActiveListId(id)}
            onNotify={notify}
          />
        </Suspense>
      );
    }

    return (
      <CatalogView
        key={`${distributorId}:${refreshTick}`}
        distributorId={distributorId}
        onOpenUpload={handleOpenUpload}
        onAddToList={handleAddToList}
        onAddedToShop={handleAddedToShop}
        onNotify={notify}
      />
    );
  };

  return (
    <div className="min-h-dvh bg-[var(--bg)] text-[var(--fg)] flex flex-col">
      <OfflineBanner
        serverUnreachable={serverUnreachable}
        onRetry={() => {
          setRefreshTick((t) => t + 1);
          fetchDistributors();
          shopRefreshRef.current?.();
        }}
      />

      {/* Encabezado compacto único (≤ 57px en móvil) con selector FC/W&E y Cargar PDF */}
      <header
        className="sticky top-0 z-40 h-[57px] px-3 sm:px-6 text-white flex items-center justify-between gap-2 no-print"
        style={{backgroundColor: 'var(--primary)'}}
      >
        <button
          type="button"
          onClick={() => setShowDistSheet(true)}
          disabled={uploadBusy}
          className="min-h-[44px] px-2.5 -ml-1 rounded-xl hover:bg-white/10 transition-colors flex items-center gap-1.5 min-w-0 disabled:opacity-70 text-left"
        >
          {distributorId === 'wye' ? (
            <span className="flex flex-col leading-none min-w-0">
              <span className="text-[13px] sm:text-sm font-bold leading-tight whitespace-nowrap">
                La Mano de Dios{' '}
              </span>
              <span className="text-[10.5px] sm:text-[11px] font-semibold leading-tight opacity-90 whitespace-nowrap">
                W&amp;E
              </span>
            </span>
          ) : (
            <span className="text-sm sm:text-base font-bold whitespace-nowrap">
              {activeInfo.name}
            </span>
          )}
          <span className="sr-only"> — cambiar de distribuidora</span>
          <ChevronDown className="w-4 h-4 shrink-0 opacity-90" aria-hidden="true" />
        </button>

        {/* Navegación horizontal solo en escritorio */}
        <nav className="hidden lg:flex items-center gap-1" aria-label="Navegación principal">
          {(
            [
              {id: 'shop', label: 'Mi Tienda'},
              {id: 'catalog', label: 'Catálogo'},
              {id: 'lists', label: 'Compras'},
            ] as Array<{id: MainTab; label: string}>
          ).map((t) => {
            const active = secondaryView === 'none' && activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => handleOpenTab(t.id)}
                className={`min-h-[40px] px-4 rounded-xl text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-[var(--primary)] shadow-sm'
                    : 'text-white/95 hover:bg-white/15 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowUploadModal(true)}
            className="min-h-[40px] px-3 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <FileUp className="w-4 h-4 shrink-0" />
            <span>Cargar PDF</span>
          </button>
          <button
            type="button"
            onClick={() => setShowMenuDrawer(true)}
            aria-label="Abrir menú"
            className="min-h-[44px] min-w-[44px] -mr-1 rounded-xl hover:bg-white/10 flex items-center justify-center shrink-0"
          >
            <Menu className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Contenido principal con expansión limpia a escritorio (max-w-7xl) */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 pt-4 pb-24 lg:pb-10">
        {renderMainContent()}
      </main>

      {/* Barra inferior fija de 3 pestañas principales en móvil */}
      <nav
        aria-label="Pestañas principales"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-[var(--card)]/95 backdrop-blur-md border-t border-[var(--border)] grid grid-cols-3 h-[62px] pb-safe no-print"
      >
        {(
          [
            {id: 'shop', label: 'Mi Tienda', Icon: Store},
            {id: 'catalog', label: 'Catálogo', Icon: ClipboardList},
            {id: 'lists', label: 'Compras', Icon: ShoppingCart},
          ] as Array<{id: MainTab; label: string; Icon: React.FC<{className?: string}>}>
        ).map((tab) => {
          const active = secondaryView === 'none' && activeTab === tab.id;
          const Icon = tab.Icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleOpenTab(tab.id)}
              className="flex flex-col items-center justify-center min-h-[44px] transition-colors"
              style={{color: active ? 'var(--primary)' : 'var(--muted-fg)'}}
            >
              <Icon className="w-5 h-5" />
              <span className={`text-[11px] mt-0.5 ${active ? 'font-bold' : 'font-medium'}`}>
                {tab.label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Menú lateral: Historial, Accesos (solo propietario), Instalar app, Cerrar sesión */}
      {showMenuDrawer && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[2px] no-print"
          role="dialog"
          aria-modal="true"
          onClick={() => setShowMenuDrawer(false)}
        >
          <div
            className="w-72 max-w-[85vw] h-full bg-[var(--card)] border-l border-[var(--border)] p-5 flex flex-col justify-between shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-[var(--border)]">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[var(--fg)] truncate">{user.displayName}</p>
                  <p className="text-xs text-[var(--muted-fg)] truncate">{user.email}</p>
                  {user.isOwner && (
                    <p className="text-[11px] font-semibold mt-0.5" style={{color: 'var(--primary)'}}>
                      Propietario
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setShowMenuDrawer(false)}
                  aria-label="Cerrar menú"
                  className="min-h-[44px] min-w-[44px] -mt-2 -mr-2 flex items-center justify-center rounded-xl text-[var(--muted-fg)]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setSecondaryView('history');
                    setShowMenuDrawer(false);
                  }}
                  className="min-h-[44px] w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-[var(--fg)] hover:bg-[var(--muted)]"
                >
                  <History className="w-4 h-4 shrink-0" />
                  <span>Historial de cargas</span>
                </button>

                {user.isOwner && (
                  <button
                    type="button"
                    onClick={() => {
                      setSecondaryView('access');
                      setShowMenuDrawer(false);
                    }}
                    className="min-h-[44px] w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-[var(--fg)] hover:bg-[var(--muted)]"
                  >
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>Accesos y códigos</span>
                  </button>
                )}

                <PWAInstallButton compact />
              </div>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              className="min-h-[44px] w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold text-[var(--danger)] hover:bg-red-50"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span>Cerrar sesión</span>
            </button>
          </div>
        </div>
      )}

      {/* Hoja inferior de selección de distribuidora */}
      <DistributorSheet
        open={showDistSheet}
        active={distributorId}
        distributors={distributors}
        locked={uploadBusy}
        onSelect={handleSwitchDistributor}
        onClose={() => setShowDistSheet(false)}
      />

      {/* Modal de carga de PDF (se descarga solo al abrir) */}
      {showUploadModal && (
        <Suspense fallback={null}>
          <UploadPdfModal
            open={showUploadModal}
            distributorId={distributorId}
            onUploadingChange={setUploadBusy}
            onApplied={(msg) => {
              notify(msg, 'success');
              setRefreshTick((t) => t + 1);
              fetchDistributors();
              shopRefreshRef.current?.();
            }}
            onNotify={notify}
            onClose={() => setShowUploadModal(false)}
          />
        </Suspense>
      )}

      {/* Hoja global para añadir producto a una lista de compra (se descarga solo al abrir) */}
      {Boolean(purchaseTarget) && (
        <Suspense fallback={null}>
          <AddPurchaseSheet
            open={Boolean(purchaseTarget)}
            distributorId={distributorId}
            product={purchaseTarget}
            onAdded={(msg) => notify(msg, 'success')}
            onError={(msg) => notify(msg, 'error')}
            onClose={() => setPurchaseTarget(null)}
          />
        </Suspense>
      )}

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
