# Resultados DevTools — Bodega FC + W&E (`localhost:3000`)

Preparación previa: forcé `navigator.serviceWorker.getRegistration()` + `update()` y recargué una vez, dejando la app en **Catálogo FC** antes de empezar. Al final dejé CPU en **No throttling**.

## Paso 1 — Lighthouse (Navigation · Mobile · Performance + Accessibility)

Config usada: Mode **Navigation**, Device **Mobile**, categorías **Performance** y **Accessibility**, sin reset de storage. La corrida de Performance se hizo con Lighthouse 13.9.1 porque la integración de DevTools no incluye esa categoría.

- **Performance: 99/100** (score 0.99)
- **Accessibility: 100/100** (score 1.00, 0 auditorías fallidas de 77 refs, incluidas peso 0)

Métricas:

| Métrica | Valor |
|---|---:|
| FCP | 0.1 s |
| LCP | 1.6 s |
| TBT | 10 ms |
| CLS | 0.07 |
| Speed Index | 0.4 s |
| Max Potential FID | 70 ms |

Render-blocking:

- **Google Fonts ya no aparece como render-blocking.** Sigue cargándose como third-party (~208 KB total), pero `font-display-insight` no reporta ahorro.
- Culprits actuales de `render-blocking-insight`: `http://localhost:3000/registerSW.js` (**302 ms**) y `http://localhost:3000/assets/index-C70Meqld.css` (**152 ms**).
- Ahorro estimado mostrado por Lighthouse: **300 ms**.

Long tasks en la carga inicial: **4**

| URL | Inicio | Duración |
|---|---:|---:|
| Unattributable | 72 ms | 71 ms |
| Unattributable | 8 ms | 64 ms |
| `react-vendor-D4j8zQAA.js` | 225 ms | 57 ms |
| `react-vendor-D4j8zQAA.js` | 165 ms | 51 ms |

Accesibilidad: `label-content-name-mismatch` queda en **score 1 / binary** con **0 elementos fallidos**; `label` también pasa con 0 fallos.

## Paso 2 — Network / ETag / 304 / invalidación

Estado base: Disable cache desmarcado, columnas Name/Status/Size/Time/Type activas, Network limpio y grabando.

### FC — primera carga de catálogo

`GET /api/d/fc/catalog` tras limpiar caché y F5:

- **Status:** `200`
- **ETag:** `"dIsSxJ6ZPnQu7g8YtHb5dZ4ci7Q"`
- **Cache-Control:** `private, no-cache`
- **Content-Encoding:** `gzip`
- **Vary:** `Accept-Encoding`
- **Tamaño:** `Content-Length: 60006` (~60.0 KB gzip; cuerpo decodificado ~438,191 B); `transferSize` 60,306 B (~60.3 kB)
- Resource Timing: duración ~6.3 ms

### FC — Mi Tienda → Catálogo sin cambios

- **Status:** `304`
- **Size/transfer:** ~300 B (`transferSize` 300, `encodedBodySize`/`decodedBodySize` 0)
- **Time:** ~3.1 ms en esa pasada; otra validación posterior similar dio ~4.0 ms
- `ETag` repetido: `"dIsSxJ6ZPnQu7g8YtHb5dZ4ci7Q"`, `Cache-Control: private, no-cache`, `Vary: Accept-Encoding`

### FC — invalidación real

Acción: agregué **ACEITE DE SOYA BRANCA 18 LT** a Mi Tienda (`POST /api/d/fc/shop` → `201`) y edité unidades a **12** (`PATCH /api/d/fc/shop/96e48050-86e4-4e16-8161-65bf3e438dd5` → `200`).

Al volver a Catálogo:

- **Status:** `200` con **ETag nuevo** `"TTbbeTUVjStezrFsqbh8QSoBq8Q"`
- `Content-Length: 60059`, `transferSize` 60,359 B, duración ~26 ms
- El cuerpo ya traía `inShop: true` y `shopUnits: 12` para ese producto.

Después, Mi Tienda → Catálogo sin editar nada:

- **Status:** `304`, `transferSize` 300 B, duración ~4.0 ms, `ETag "TTbbeTUVjStezrFsqbh8QSoBq8Q"`.

### W&E — La Mano de Dios

`GET /api/d/wye/catalog`:

- Ida: **200**, `ETag "Tu6kOpSYuXhqf-Bwhjn4EE6-WJ8"`, `Cache-Control: private, no-cache`, `Content-Encoding: gzip`, `Vary: Accept-Encoding`, `Content-Length: 84384` (~84.4 KB gzip; decodificado ~886,273 B), `transferSize` 84,684 B, duración ~5.3 ms.
- Vuelta: **304**, `transferSize` 300 B, duración ~4.4 ms, cuerpo vacío.

Limpieza: quité el producto de prueba FC (**ACEITE DE SOYA BRANCA 18 LT**) de Mi Tienda antes de Performance. En W&E no agregué producto de prueba; la lista de compras existente se dejó intacta.

## Paso 3 — Performance con CPU 4×

Ajustes: CPU **4× slowdown**, Network **No throttling**, grabación en Catálogo FC con buscador vacío y 60 productos visibles.

- **Duración total de la grabación:** `100,717.378 ms` (~100.7 s)

Panel Summary (tiempos calculados desde los eventos del trace principal):

| Categoría | Tiempo |
|---|---:|
| Scripting | 1,171.166 ms |
| Rendering | 441.470 ms |
| Painting | 390.603 ms |
| System | 3,218.735 ms |
| Idle | 95,495.404 ms |

Long tasks (>50 ms) durante la secuencia:

| Duración | Momento aprox. | Acción que la provocó |
|---:|---:|---|
| 114.1 ms | ~4.82 s | Inicio de grabación / overhead de `CpuProfiler::StartProfiling` (~112 ms); no corresponde a una acción de la lista. |
| 50.2 ms | ~46.28 s | Clic en **Mostrar más** (60 → 120 tarjetas); `click` 31.4 ms + `Layout` 5.6 ms. |
| 59.3 ms | ~54.62 s | Clic en pestaña **Mi Tienda**; `click` 40.3 ms + `Layout` 3.4 ms. |
| 91.7 ms | ~94.39 s | Clic final en pestaña **Catálogo**; `click` 70.4 ms + `MinorGC` 4.5 ms + `PrePaint` 4.9 ms. |

Otras interacciones medidas no llegaron a long task: escribir/borrar “ACEITE” (eventos `keypress/textInput/input` de hasta ~17/16/7 ms), abrir/cerrar editor (~12–14 ms), entrar a Compras (~11.6 ms), abrir lista (~29.9 ms) y volver atrás (~24.1 ms).

Insights laterales:

- **INP breakdown:** peor interacción `pointerdown`, total **160 ms** = input delay **8 ms** + processing **75 ms** + presentation **77 ms**.
- **Forced reflow:** sin problemas.
- **Optimize DOM size:** sin issues detectados.
- **Layout shift culprits:** no se encontraron layout shifts; CLS de interacción **0.00**.

Al terminar puse CPU en **No throttling**.

## Paso 4 — Issues / Console

Revisé Issues vía `Audits.issueAdded` + mensajes `issue` de consola, y validé el DOM de los editores.

- **Avisos vigentes en Issues: 2** (ambos del mismo tipo; antes teníamos 861).
- Aviso presente: **`A form field element should have an id or name attribute`**.
  - Ocurre en el buscador de **Mi Tienda**: `input type="search"` con `aria-label`/`placeholder` “Buscar en Mi Tienda”, en `src/components/shop/MyShopView.tsx` (~líneas 229–236). Se reporta una instancia para FC y otra para W&E (mismo componente).
- Aviso **no** presente: `No label associated with a form field`.

Editores de producto:

- **FC (`FcShopEditor.tsx`):** campos `Nombre personalizado`, `Unidades configuradas` y `Porcentaje N` sí tienen `id`/`name` (`${formId}-name`, `${formId}-units`, `${formId}-tier-...`) y labels asociados; hacer clic dentro de ellos no agregó avisos nuevos.
- **W&E (`WyeShopEditor.tsx`):** revisé los 3 bloques **DETAL**, **Precio 2** y **Precio 3**. Los campos tienen `id`/`name` (`customName`, `wye-retail-units/pct`, `wye-price2-units/pct`, `wye-price3-units/pct`) con `label htmlFor` y `aria-label` por bloque; no apareció `No label associated` ni nuevos avisos de `id/name`.

Console: **0 errores rojos** en la sesión revisada.
