# Resultados DevTools — Bodega FC + W&E

- **URL auditada:** `https://school-depot-decades-jazz.trycloudflare.com/` (HTTPS, Cloudflare Tunnel → servidor local)
- **Navegador:** Chrome 159, ventana de incógnito, depuración remota vía `chrome://inspect`
- **Cuentas:** OWNER `darwinvillalobos593@gmail.com` / NO-OWNER `villalobosdarwin050@gmail.com`
- **Datos de prueba creados:** Mi Tienda W&E (4 productos con `· (6/12 Und.)`), Mi Tienda FC (3 productos), lista de compra "Pruebas Devin" en ambas distribuidoras con cantidades 3/5/7 y mezcla VES/USD.
- **Nota metodológica:** el panel Security de DevTools no es accesible vía MCP; TLS/certificado se verificaron con `openssl s_client` y cabeceras con las peticiones reales de red. Lighthouse Performance no está incluido en la herramienta MCP (`lighthouse_audit` excluye performance); las métricas de performance proceden de trazas CDP (`performance_start_trace`).

## Security
- Panel Security (HTTPS / TLS / Certificado / Mixed content):
  - TLS 1.3, cifrado `TLS_AES_256_GCM_SHA384`, intercambio de claves moderno.
  - Certificado: `CN=trycloudflare.com`, emitido por `Google Trust Services (WE1)`, válido 03/12/2026 → 03/03/2027. Válido y de confianza.
  - Todos los recursos servidos por HTTPS (app + Google Fonts); sin mixed content.
- Cookie bodega_sid (HttpOnly / Secure / SameSite / Partitioned):
  - `Set-Cookie: bodega_sid=<token>.<firma-HMAC>; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=None; Partitioned` — valor opaco con punto separador, ~30 días. **Correcta en todo.**
- document.cookie muestra bodega_sid?: **No** (devuelve `""`).
- Cabeceras (X-Powered-By / Cache-Control / Content-Encoding / HSTS / CSP / X-Content-Type-Options / X-Frame-Options):
  - `X-Powered-By`: **NO aparece** (desactivado en la app).
  - `Cache-Control`: `no-cache` en HTML; `private, no-cache` en `/api/d/fc/catalog` (con `ETag`, revalidación → **304 Not Modified** confirmado); `private, no-store` en `/api/auth/session`, `/api/d/fc/shop`, `/api/auth/login`.
  - `Content-Encoding`: `gzip` en HTML y JSON.
  - `Strict-Transport-Security`, `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`: **NO presentes** en las respuestas (el origen es Cloudflare Tunnel; la app no los emite).
  - Respuestas JSON revisadas (`/api/auth/session`, `/api/d/fc/shop`, `/api/d/fc/catalog`): **no exponen** contraseñas, hashes scrypt, `SESSION_SECRET` ni rutas absolutas.
- Pruebas activas (404 JSON / 401 sin sesión / 403 usuario normal / XSS texto plano):
  - `/api/no-existe-test` → **404** `{"error":"Ruta no encontrada."}` (JSON limpio, sin stack trace). ✔
  - Sin sesión (`credentials:'omit'`): catalog, shop, lists, admin → las 4 devuelven **401**. ✔
  - NO-OWNER en `/api/admin/access` → **403** `{"error":"Solo el propietario puede administrar los accesos."}`. ✔
  - Búsqueda `<img src=x onerror=alert('XSS')>` en Catálogo → se muestra como texto en "No se encontraron productos para esta búsqueda."; **no se inyecta `<img>` ni se ejecuta alerta**. ✔
- Service Worker Cache Storage contiene /api/?: **No** — solo `workbox-precache` (assets de la app) y cachés de Google Fonts. SW en estado `activated`. ✔
- Cantidad total de Issues: **0** (sin advertencias de consola tipo issue; solo errores de red esperados durante las pruebas 401/403/404 y del escenario Offline).

## Lighthouse
(Herramienta MCP: Accessibility / Best Practices / SEO / Agentic Browsing. Performance excluido por diseño de la herramienta → ver sección Performance.)
- Catálogo FC Mobile: **A11y 100 / BP 100 / SEO 54 / Agentic 50**. Fallos: `is-crawlable` y `robots-txt` (el `robots.txt` que sirve el túnel Cloudflare es el boilerplate de Cloudflare, no del app), `llms-txt`, `ard-schema`.
- Mi Tienda W&E Mobile: **A11y 100 / BP 100 / SEO 54 / Agentic 50**. Mismos fallos SEO/Agentic + `label-content-name-mismatch` (botón distribuidora: texto visible "La Mano de Dios W&E" vs aria-label "…— cambiar de distribuidora").
- Catálogo FC Desktop: **A11y 95 / BP 100 / SEO 54 / Agentic 50**. Fallo adicional: `color-contrast` — botón nav "Catálogo" blanco sobre `#578872` = **4.06:1** (< 4.5).
- Métricas (de trazas CDP, no de Lighthouse): Escenario A (móvil 375px, CPU 4×, Fast 3G): **FCP ~284 ms, LCP 28.249 ms, CLS 0.07**. CLS en corrida desktop Lighthouse: 0.04.
- registerSW.js con defer?: **Sí** — `<script id="vite-plugin-pwa:register-sw" src="/registerSW.js" defer>` en el HTML; `manifest.webmanifest` → 200.

## Performance intensivo
- Escenario A (4× CPU + Fast 3G, reload + scroll): **LCP 28,2 s** (cuello de botella: render delay 28,2 s tras TTFB ~4 ms — esperable con catálogo de 1201 ítems bajo throttling), **CLS 0.07**, **~6 long tasks** (>50 ms, máx ~90 ms), scripting/painting dominados por `v8.callFunction`/`FunctionCall`/`Paint`. Fluidez aceptable para el perfil de hardware simulado.
- Escenario B (6× CPU + Slow 3G + edición rápida qty+USD): **2 long tasks** (máx 273 ms), CLS 0.04, sin eventos INP medibles (los clicks sintéticos no generan EventTiming). **Ninguna cantidad se reseteó a 1**: estado final servidor `3 / 8 / 7` — la edición 5→8 + USD inmediato **sí persistió** (verificado vía API). Nota: los PATCH de moneda se coalescen (12 toggles → ~6 PATCH), comportamiento correcto.
- Escenario C (Offline → reconexión): banner "Sin conexión con el servidor. Los cambios no se guardan sin conexión." ✔; toggle USD offline **falló con aviso y restauró el estado anterior** (USD siguió pressed, qty 8 intacta); tras reconexión el cambio VES **sí se guardó**, banner desapareció tras reload, cantidades 3/8/7 intactas. **Errores rojos en Console: solo `net::ERR_INTERNET_DISCONNECTED` esperado durante offline**; sin errores no manejados.

## Memory
- Snapshot 1 (MB): archivo 9,69 MB (~6,9 MB usedJSHeap)
- Snapshot 2 (MB): 12,42 MB
- Snapshot 3 (MB): 12,45 MB
- Size Delta (S3 vs S2) y Detached DOM: **Δ ≈ +0,03 MB / +420 nodos** (vs +2,7 MB en S1→S2) → crecimiento estabilizado, **sin indicios de fuga**. Nodos de elementos HTML idénticos entre S2 y S3 (240). Deltas residuales en objetos de sistema (InstructionStream, ResourceTiming, LayoutShift), ningún `Detached HTMLElement` creciente detectado.

## Accessibility & Layout móvil (375px)
- scrollWidth <= innerWidth?: **true** (375 = 375) en Mi Tienda W&E con `· (6 Und.)`/`· (12 Und.)` visibles sin scroll horizontal.
- VES/USD contraste >= 4.5:1 (FC y W&E) y role="group" / aria-pressed:
  - Ambas distribuidoras: contenedor `role="group"` + `aria-label="Etiqueta de moneda"`, botones con `aria-pressed` true/false correctos.
  - FC: activo blanco sobre `#2D6A4F` → **6,39:1** ✔. W&E: blanco sobre `#111111` → **18,88:1** ✔.
  - Nota: texto inactivo (gris `rgb(120,113,108)`) da 4,38:1 — levemente bajo 4,5 para texto normal.
- Foco por teclado en lista (FC): **Cantidad → VES → USD → Quitar producto** ✔; **Enter sobre VES activó la moneda** (verificado en servidor, cantidad intacta) ✔.
- Campos sin id/name (en las pantallas probadas): **0** en detalle de lista, Catálogo, Mi Tienda y Compras.

## Observaciones / hallazgos
1. **SEO 54**: `robots.txt` y `is-crawlable` fallan porque el túnel Cloudflare sirve su propio robots.txt (content signals), no el de la app — fuera del control del código, pero penaliza el score.
2. **Contraste 4,06:1** en botón "Catálogo" del nav desktop (blanco sobre `#578872`) — único fallo de accesibilidad real en desktop.
3. **`label-content-name-mismatch`**: botón de distribuidora en W&E — el texto visible no coincide con el aria-label.
4. **Cabeceras de seguridad ausentes** en origen (HSTS, CSP, X-Content-Type-Options, X-Frame-Options, Referrer-Policy) — la app no las emite; Cloudflare Tunnel tampoco las añade.
5. **LCP 28 s bajo throttling extremo** es esperable por el volumen del catálogo; en condiciones reales será muy inferior.
