# DEVTOOLS_MUESTRAS — Resultados de DevTools sobre http://localhost:3000

**Fecha:** 27/12/2026 · **Navegador:** Chrome 159.0.8154.112 (Linux) · **Lighthouse:** 13.6.0
**App:** Bodega FC + W&E (PWA, React/Vite, Service Worker con Workbox). Sin archivos de la app modificados.

Las capturas son los paneles reales de DevTools, tomadas a 1760 px de ancho para que sean legibles.

---

## 1. Lighthouse — móvil, modo Navigation (Performance + Accessibility)

**Configuración:** Mode *Navigation* · Device *Mobile* (emulación Moto G Power 2022, 412×823) · throttling **simulado** (Slow 4G: 150 ms RTT / 1,6 Mbps, CPU ×4) · categorías Performance y Accessibility.

| Categoría | Puntaje |
|---|---|
| **Performance** | **97 / 100** |
| **Accessibility** | **100 / 100** |

| Métrica | Valor | Puntaje |
|---|---|---|
| First Contentful Paint (FCP) | 0,1 s (149 ms) | 100 |
| **Largest Contentful Paint (LCP)** | **1,2 s (1.175 ms)** | 100 |
| **Total Blocking Time (TBT)** | **210 ms** | 89 ⚠ |
| **Cumulative Layout Shift (CLS)** | **0** | 100 |
| Speed Index | 0,9 s (870 ms) | 100 |
| Time to Interactive | 1,2 s | — |
| Max Potential FID | 140 ms | 88 ⚠ |

### Alertas principales

- **TBT 210 ms** (única métrica en amarillo) — 8 *long tasks* durante la carga:
  `react-vendor` 136 ms @316 ms · `index-Bry3D7k3.js` 91 ms @141 ms · documento 86 ms @10 ms · `react-vendor` 83 / 78 / 71 ms · documento 58 ms · 50 ms.
  Trabajo del hilo principal: 1,6 s (Other 771 ms · Script Evaluation 355 ms · Style & Layout 320 ms · Rendering 66 ms · Parse/Compile 62 ms).
- **LCP 1,2 s** — el elemento es el texto de cabecera `Bodega FC · Tasa 925,00 Bs · Fecha 17/11/2026 · 1201 de 1201` (`<span class="font-semibold">`). Desglose: TTFB 40 ms + *element render delay* 590 ms (el LCP depende de React, no de la red).
- **CLS 0** — sin cambios de diseño durante la carga. ✔
- **Render-blocking requests** — ahorro estimado **690 ms**: hoja de estilos de Google Fonts (780 ms), `/registerSW.js` (320 ms), `/assets/index-D97LSpbg.css` (170 ms).
- **Network dependency tree** — cadena crítica máxima 535 ms: `index.html → fonts.googleapis.com/css2 → fonts.gstatic.com/*.woff2` (JetBrains Mono).
- JS execution time 0,4 s (`react-vendor` 430 ms en total). Único tercero: Google Fonts.

### Accesibilidad

- 17 auditorías automáticas superadas, 48 no aplicables, 10 manuales pendientes (focusable-controls, interactive-element-affordance, logical-tab-order, visual-order-follows-dom, focus-traps, managed-focus, use-landmarks, offscreen-content-hidden, custom-controls-labels, custom-controls-roles).
- ⚠ **1 auditoría fallida con peso 0** (no baja el puntaje pero es un problema real): `label-content-name-mismatch` — el botón de cabecera muestra el texto visible **"Bodega FC"** pero su nombre accesible es `aria-label="Cambiar de distribuidora"`. WCAG 2.5.3 *Label in Name*.

**Nota:** la auditoría se ejecutó con el Service Worker activo (los JS/CSS salieron del precache con 0 B transferidos; solo 60 KiB fueron a red). Se desactivó "Reset storage" para no borrar la cookie de sesión (`bodega_sid`).

**Archivos:** `01_lighthouse_movil_resumen.png` · `01b_lighthouse_performance_detalle.png` · `01c_lighthouse_accessibilidad.png` · `01_lighthouse_informe_completo.png` · `01_lighthouse_informe.html` (informe interactivo) · `01_lighthouse_informe.json`

---

## 2. Network — pesos reales y caché

**Configuración:** *Disable cache* activado · recarga (F5) · Catálogo FC · cambio a W&E. Grabación detenida tras el cambio.

**Resumen del panel:** 21 peticiones · **232 kB transferidos** · **2,7 MB de recursos** · DOMContentLoaded 84 ms · Load 84 ms · Finish 10,39 s (incluye la espera hasta cambiar a W&E).

### Quién sirve cada recurso

| Origen | Peticiones | Bytes transferidos | Recursos |
|---|---|---|---|
| **Service Worker (precache)** | 14 | 0 B | 474 KB |
| **Red** | 7 | 231.688 B (232 kB) | 2,2 MB |

"Disable cache" solo evita la caché HTTP; **no afecta al Service Worker**, que entrega desde su precache `index.html`, los 4 JS (`react-vendor` 217,5 KB, `index` 93,7 KB, `icons-vendor` 10 KB, `rolldown-runtime` 0,6 KB), el CSS (34,6 KB), 3 fuentes woff2 (95,6 KB), manifest e iconos. En el panel aparecen como *(ServiceWorker)*.

### Peticiones a red

| Petición | Transferido | Recurso | Tiempo | Codificación |
|---|---|---|---|---|
| `/api/auth/session` | 456 B | 209 B | 8,7 ms | — |
| `/api/distributors` ×3 | 736 B c/u | 488 B | 2–15 ms | — |
| `/api/d/fc/catalog` | **60.050 B** | 437.924 B | 5,0 ms | gzip (59.796 B) |
| `/api/d/wye/catalog` ×2 | **84.487 B** | 886.141 B | 3,7–17,3 ms | gzip (84.233 B) |

### Headers de `catalog` (`/api/d/wye/catalog`)

```
Content-Encoding: gzip          ✔ confirmado
Content-Length: 84233
Content-Type: application/json; charset=utf-8
Cache-Control: private, no-store
Vary: Accept-Encoding
Protocolo: http/1.1 · Remote Address: 127.0.0.1:3000 · 200 OK
```

La petición viaja con `Cache-Control: no-cache` + `Pragma: no-cache` por "Disable cache". Ratio de compresión: catálogo FC 438 KB → 60 KB (7,3×); W&E 886 KB → 84 KB (10,5×).

### Observaciones

- El catálogo W&E se descargó dos veces en la secuencia (al recargar con W&E activo y al volver a cambiar).
- `Cache-Control: private, no-store` en los catálogos: cada recarga paga 60–84 KB aunque no hayan cambiado.
- El servidor habla HTTP/1.1 (sin h2/h3); en localhost no impacta, pero en producción conviene habilitarlo.
- **Re-descargas de catálogo:** durante las rondas de navegación, la app volvió a pedir el catálogo ~2 veces por cada ciclo de pestañas (28 peticiones en 60 s), aunque el dato no cambiara.

**Archivos:** `02_network_disable_cache_recarga_fc_a_we.png` · `02b_network_headers_catalog_gzip.png` · `02_network_peticiones.csv`

---

## 3. Performance — fluidez con CPU 4× slowdown

**Configuración:** CPU throttling *4× slowdown – recommended* (equivalente a un móvil de gama media/baja). Grabación de **10,16 s** navegando: buscador (`ACEITE` → 33 resultados), borrar búsqueda, *Mostrar más* (60 → 120 ítems), scroll, Mi Tienda, abrir/cerrar el editor de producto, Compras → abrir lista → volver, Catálogo.

### Panel Summary (rango completo 23,65 s – 33,81 s)

| Categoría | Tiempo | % del rango |
|---|---|---|
| **Rendering** | **767 ms** | 7,5 % |
| **Scripting** | **663 ms** | 6,5 % |
| System | 322 ms | 3,2 % |
| **Painting** | **131 ms** | 1,3 % |
| Total (rango) | 10.163 ms | — |

Hilo principal ocupado ≈ 1.883 ms (≈18,5 % del rango); el resto es tiempo ocioso entre acciones.

### Long tasks (marcas rojas) y frames largos

Aparecen **marcas rojas de Long Task en al menos 7 tareas**. Bloques largos del hilo principal (track *Frames*):

| Duración | Acción asociada |
|---|---|
| **1.488,5 ms** | escribir en el buscador (re-render de 60 → 33 tarjetas) |
| **1.505,3 ms** | volver al Catálogo al final |
| 860,7 ms | abrir el editor de producto |
| 735,9 ms | scroll tras "Mostrar más" |
| 702,5 ms | entrar en Mi Tienda |
| 685,7 ms | "Mostrar más" (60 → 120 tarjetas) |
| 618,9 ms | borrar la búsqueda |
| 602,1 ms | cerrar el editor |
| 518,5 ms | abrir la lista |

Con CPU 4×, cada acción cuesta entre 0,5 y 1,5 s de hilo principal bloqueado: en un teléfono lento la interfaz se congelaría perceptiblemente al filtrar o al pasar de pestaña.

### Insights del panel

- **Forced reflow**, **Optimize DOM size** (1.083 elementos al cargar; muchos más con "Mostrar más") y **Layout shift culprits** (CLS 0,05 durante la interacción).
- INP aparece como "–": los clics fueron programáticos (sin latencia real de entrada), así que esa métrica no es representativa.
- Sin terceros relevantes: `[unattributed]` 1.602 ms de hilo principal, `localhost` 281 ms.

**Archivos:** `03_performance_cpu4x_resumen.png` · `03b_performance_summary_panel.png` · `03c_performance_frames_longtasks.png`

---

## 4. Memory — posibles fugas

**Configuración:** Heap snapshot. Navegación de ≈2,5 min: 34 ciclos abriendo/cerrando los editores de Mi Tienda, abriendo la lista, usando el buscador y alternando **FC ↔ W&E** (20 cambios de distribuidora).

| Snapshot | Total | Contexto principal de la app |
|---|---|---|
| **#1** (antes de navegar) | **13,3 MB** | 11,1 MB |
| **#2** (tras 14 + 11 ciclos) | **20,7 MB** (+7,4 MB, +56 %) | 18,4 MB |
| #3 (extra, tras 9 ciclos más) | 21,9 MB (+1,2 MB) | — |

### Sí creció: ¿de qué?

Comparación #1 → #2: arrays +1,2 MB · cierres +689 kB · código compilado +472 kB · cadenas +315 kB y, sobre todo, **nodos DOM desconectados**: 8.982 `Detached UniqueElementData`, 7.719 `Detached Text`, 4.581 `Detached <div>`, 483 `Detached <button>` con sus SVG.

### Quién retiene esos nodos

En el Summary del snapshot #3 el mayor retenedor es **`blink::InspectorDOMAgent` (11,9 MB, 54 %)**. La cadena de retenedores de un `<article>` (tarjeta de producto) desconectado es:

```
Detached <article>  ←  Detached <div class="grid grid-cols-1 lg:grid-cols-2 gap-3">
                     ←  HashTable<int, Member<Node>>        (mapa id→nodo del agente DOM)
                     ←  blink::InspectorDOMAgent            (54 %)
                     ←  DevToolsSession
```

Es decir: **las tarjetas muertas las mantiene vivas el propio DevTools adjunto** (efecto observador del agente DOM, incluido el MCP), no una estructura de la app.

### Señales del lado de la app

- El heap JS de la página (`performance.memory`) oscila en dientes de sierra (6,6 → 20,6 MB) y **vuelve a ~9–10 MB tras cada GC**: no hay crecimiento monotónico de objetos JS.
- No se crearon contextos nativos nuevos entre #1 y #2 (los mismos 7): abrir/cerrar editores y diálogos no deja contextos huérfanos.
- Los datos de catálogo en memoria son pequeños (≈1.200 objetos, 68 kB).
- El crecimiento del total se desacelera (+7,4 MB en 25 ciclos → +1,2 MB en 9 ciclos) aunque el número de nodos desconectados siga subiendo: los nuevos nodos comparten estilos y cadenas que ya estaban retenidos.

### Conclusión

**No hay evidencia de fuga de memoria en la app** en esta sesión. El aumento de 13,3 → 20,7 MB que muestra DevTools está dominado por el agente DOM de DevTools. Eso sí, mientras DevTools esté adjunto los nodos desconectados siguen creciendo con cada ciclo de navegación (≈360 por ciclo entre #1 y #2; ≈620 por ciclo entre #2 y #3), así que una medición larga con DevTools abierto seguirá subiendo. Para validar sin efecto observador: medir `performance.memory` en una pestaña sin DevTools, o usar `performance.measureUserAgentSpecificMemory()`.

**Archivos:** `04_memory_comparacion_snapshot1_vs_snapshot2.png` · `04b_memory_snapshot2_summary.png` · `04c_memory_snapshot2_retained_by_detached.png` · `04d_memory_comparacion_snapshot2_vs_snapshot3.png` · `04e_memory_snapshot3_retainers_article.png`

---

## Hallazgos adicionales

- **Issues (861 "possible improvements")**: `A form field element should have an id or name attribute` y `No label associated with a form field`. Se acumulan cada vez que se abre el editor *Editar producto* (sus inputs no tienen `id`/`name` ni etiqueta asociada). Lighthouse no lo detectó porque el editor está cerrado al auditar.
- La pestaña Console de la app solo mostró un 404 provocado por mí (`/api/lists`, no existe).

---

## Metodología y transparencia

- Trabajé sobre la ventana de DevTools de tu Chrome (depuración remota en `127.0.0.1:9222`). Para que las capturas fueran legibles, di a esa ventana un viewport virtual de 1760 px y guardé las imágenes mediante un receptor local temporal en `127.0.0.1:8765` (ya detenido). Ningún dato salió de tu máquina.
- La conexión directa al puerto de depuración quedó a la espera de permiso; si Chrome te mostró un aviso de "depuración remota", puedes descartarlo.
- **Datos de prueba creados y eliminados**: la lista *Compra del 27/12/2026* (en W&E) y 2 productos en Mi Tienda (en W&E). Ambos borrados con la propia UI; Mi Tienda y Compras quedaron vacías y la app en **Catálogo FC**, como la encontré.
- **Ajustes de DevTools restaurados**: Disable cache (off), CPU throttling (ninguno), anchos de columna de Network (por defecto), "Reset storage" de Lighthouse (por defecto), acoplamiento a la derecha. No restauré el orden de pestañas: **Security** quedó al final de la barra (antes iba entre Application y Lighthouse) — se arrastra.
- La columna **Waterfall** de Network estaba oculta en tu configuración; la activé solo para las capturas y la dejé como estaba. Para verla: clic derecho en la cabecera de columnas → *Waterfall*.
- La captura de Headers está recortada antes de *Request headers* para no exponer la cookie de sesión.
- La ventana de DevTools sigue abierta, acoplada a la derecha, con la traza de Performance y los 3 snapshots de Memory; ciérrala con × para descartarlos.
