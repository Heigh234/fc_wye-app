# Especificación funcional definitiva
## Bodega FC + La Mano de Dios - W&E

Versión consolidada — 26 de diciembre de 2026
Revisión: stack tecnológico decidido; reglas de normalización, nombres en mayúsculas y fecha FC definidas; parsers por construir y validar al 100%.
Construcción desde cero. Este documento sustituye la especificación anterior y reúne las decisiones aprobadas durante la revisión funcional.

## 1. Naturaleza, alcance y prioridades

Aplicación web móvil para una misma bodega, compartida por el propietario y las cuentas Gmail que autorice. Incluye dos distribuidoras independientes: Bodega FC y La Mano de Dios - W&E. No son dos bodegas ni espacios por usuario.

Incluye autenticación, catálogo versionado desde PDF, Mi Tienda, compras, consultas, listas vinculadas, cierre permanente, documentos internos imprimibles y descargables en PDF, historial y PWA instalable.

Prioridades: aislamiento entre distribuidoras, construcción y validación al 100% de los parsers, exactitud de cálculos, integridad de operaciones compartidas, documentos congelados y usabilidad móvil sin recortes.

> **REQUISITO CRÍTICO: LOS PARSERS FC Y W&E DEBEN CONSTRUIRSE Y VALIDARSE AL 100%.**
> La tecnología del parser está decidida en la sección 29.1. Ningún parser llega a producción sin cumplir los criterios de la sección 7.

### Criterio y decisión tecnológica

Criterio: la opción más simple que cumpla los requisitos, con mantenimiento activo, compatible con el resto de lo elegido y con el menor número de dependencias posible, incluidas las transitivas. No se añade una dependencia si las ya elegidas resuelven la necesidad. Cada elección se documenta con su motivo.

Decisión (sección 29.1): servidor propio en una laptop dedicada, Python con Bottle y pypdfium2, SQLite en modo WAL, escritor de PDF propio, HTTPS local con Caddy y acceso remoto con Tailscale Funnel. La aplicación debe funcionar dentro de la bodega sin internet; el acceso desde fuera requiere conexión.

## 2. Usuarios, autenticación y autorización

### 2.1. Identidad y acceso

La autenticación es propia del servidor, sin proveedor externo, según la decisión de la sección 29.1.

El método principal es correo electrónico y contraseña. Funciona con y sin internet dentro de la red local. Las contraseñas se guardan con hash scrypt con sal y parámetros por usuario. Las sesiones se guardan en la base y se entregan en una cookie firmada, HttpOnly, Secure y SameSite; el servidor puede invalidarlas. Los intentos de ingreso fallidos se limitan, porque la aplicación es accesible desde internet.

Google OAuth es un método complementario y solo opera con internet y con una URL de retorno que Google acepte (sección 29.5). La contraseña de la aplicación es independiente de la contraseña de Google. El formulario propio nunca solicitará la contraseña de Google. Si una persona usa ambos métodos, deben corresponder a una misma identidad vinculada por correo verificado y no crear cuentas operativas ni espacios de datos diferentes. Se implementará y probará la vinculación; no se resolverá duplicando usuarios ni confiando en un correo enviado por el navegador.

La aplicación se registrará como cliente OAuth en Google únicamente para obtener su Client ID y Client Secret. Se configurarán la pantalla de consentimiento, los datos de identidad mínimos necesarios y las URL autorizadas de retorno. No se solicitará acceso a Gmail, Drive u otras API ajenas al ingreso.

No hay servicios de nube de pago en el stack: los costos son electricidad, conexión a internet y, de forma opcional, un proveedor SMTP. Se comprobarán condiciones y límites vigentes de cualquier servicio externo antes de producción. No se presupone gratuidad.

El Client Secret de Google, la clave de firma de cookies y demás secretos permanecerán en configuración segura del servidor, fuera del repositorio y con permisos restringidos. Nunca se incluirán en código cliente, repositorios públicos ni variables expuestas al navegador.

No habrá registro público con acceso a la bodega. Autenticarse no otorga autorización por sí solo. El servidor verificará la identidad y el permiso en cada operación protegida, incluidas consultas y descargas de archivos.

Existirá una cuenta propietaria inicial creada administrativamente. Solo el propietario puede autorizar y retirar acceso a correos Gmail concretos. No basta pertenecer al dominio gmail.com: debe coincidir la cuenta específica autorizada, con identidad verificada. Las cuentas autorizadas acceden a toda la operación de FC y W&E.

### 2.2. Permisos

Propietario y usuarios autorizados pueden cargar PDF, gestionar catálogo y Mi Tienda, configurar unidades y porcentajes, crear, editar y eliminar listas abiertas, vincular, finalizar, consultar historial y descargar documentos y PDF originales.

Solo el propietario administra accesos. No se introducen roles de empleados, permisos operativos parciales ni espacios personales. Las restricciones del negocio se aplican también al propietario: nadie edita o elimina documentos finalizados desde la aplicación.

### 2.3. Datos compartidos y sesiones

Todos utilizan la misma base y contenido de la bodega. Los cambios guardados son comunes, no copias por usuario. Se admite acceso desde varios dispositivos.

La sesión persistirá entre aperturas, salvo cierre manual, borrado de datos del navegador o invalidación de seguridad. Cerrar sesión afecta al navegador o contexto de aplicación correspondiente y limpia su caché de interfaz y datos de negocio almacenados para la sesión. No modifica la base ni los PDF descargados.

Se ofrece recuperación de contraseña por correo y capacidad administrativa para revocar todas las sesiones ante pérdida de dispositivo. Retirar autorización bloquea las solicitudes posteriores aunque exista una sesión activa; se muestra Acceso no autorizado. No se borran acciones históricas ni documentos. No es posible retirar copias ya descargadas.

Cada dispositivo recuerda su última distribuidora. La PWA instalada mantiene el requisito de persistencia, sin prometer compartir automáticamente la sesión previa del navegador.

## 3. Aislamiento obligatorio por distribuidora

Configuración, cargas, archivos, catálogo, identidades de producto, precios, Mi Tienda, listas, elementos, documentos finales e historial pertenecen obligatoriamente a una distribuidora.

Toda operación del servidor recibe y valida el contexto de distribuidora. Toda lectura filtra por él y toda escritura valida la pertenencia de sus referencias. No se permiten relaciones, búsquedas, vinculaciones o resultados cruzados. La coincidencia de nombre entre FC y W&E nunca une productos.

La base debe impedir relaciones cruzadas además de la validación de aplicación, mediante claves foráneas compuestas con la distribuidora y claves foráneas activadas en cada conexión. Los archivos están en una carpeta privada del servidor, segregada por distribuidora, y solo se entregan a través de la API tras verificar identidad, autorización y distribuidora. No existen URL públicas ni credenciales de almacenamiento para el navegador.

## 4. Navegación y selector

Tres pestañas principales: Mi Tienda, Catálogo y Compras. Encabezado con identidad activa, selector y Cargar PDF. Historial y administración de accesos tendrán entradas claras; esta última solo visible y utilizable por el propietario.

Selector compacto con hoja inferior y dos opciones grandes: Bodega FC y La Mano de Dios - W&E. La activa queda marcada. Primera apertura: FC. Posteriores: última utilizada en ese dispositivo.

Al cambiar se renuevan todos los datos y estados visuales; se cierran selecciones y modales que dependan del contexto anterior. Desde un detalle de lista se vuelve a las listas de la nueva distribuidora. No se muestra provisionalmente contenido de la anterior.

Durante la carga de PDF iniciada en ese contexto, el selector queda bloqueado temporalmente. Una carga en FC no impide a otra persona trabajar o cargar en W&E.

## 5. Identidad visual

Paleta común:

| Función | Color |
|---|---|
| Fondo | #FFFBF5 |
| Texto | #292524 |
| Tarjeta | #FFFFFF |
| Atenuado | #F2EDE4 |
| Texto atenuado | #78716C |
| Destructivo y subida | #DC2626 |
| Bajada | #16A34A |
| Borde | #E7E0D5 |

FC: primario #2D6A4F, oscuro #1B4332 y suave #D8F3E3.
W&E: primario #111111, oscuro #000000 y suave #F5F5F4.

El tema activo se aplica a encabezado, botones principales, pestaña activa, franja de información, foco, selección y confirmaciones primarias no destructivas. La identidad instalada de la PWA será única para la aplicación; el tema interior y el color de tema en ejecución reflejarán la distribuidora donde sea compatible.

## 6. Modelo conceptual y versionado

El modelo contempla distribuidoras, configuración con carga activa, cargas PDF, identidades de producto, entradas y precios por carga, entradas de Mi Tienda, configuración de venta, listas, elementos por sección, cierres y documentos finales con líneas congeladas.

Cada carga conserva archivo privado, nombre original, momento de carga, cuenta responsable, estado y resultado de procesamiento, tasa, cantidad de productos y fecha documental solo en FC. Estados funcionales: pendiente, aplicada, no aplicada y fallida. Se conserva qué carga es vigente sin perder el historial de las aplicadas anteriormente.

Cada identidad de producto conserva distribuidora, identidad normalizada y primera carga. Cada entrada de catálogo conserva el nombre documental y precios de esa carga. Los documentos finales capturan sus propios nombres e importes y no dependen de datos mutables para reconstruirse.

Mi Tienda guarda nombre personalizado, posición y configuración de venta; no precios manuales. Las cantidades documentales del parser y las unidades configurables son campos separados.

Las listas tienen nombre, tipo compra/consulta/vinculada, estado abierta/finalizada y momento de finalización. Sus elementos incluyen sección, identidad cuando existe, nombre manual o respaldo cuando corresponde, cantidad, posición, etiqueta VES/USD y variante en compra.

## 7. Parsers: construcción, validación y contratos

**Los parsers FC y W&E se construirán para este proyecto y deben quedar 100% validados antes de producción.** Son dos componentes separados, uno por distribuidora. Se escriben en Python 3.11 o superior con pypdfium2 y un agrupado propio de palabras y columnas por coordenadas (sección 29.1). El material aportado sirve como referencia de comportamiento, no obliga a usar su tecnología.

### 7.1. Criterios de validación (obligatorios para ambos)

«100% validado» significa:

- Sobre un conjunto acordado de PDF reales con resultados esperados revisados manualmente, coinciden el 100% de los productos y campos, sin omisiones ni productos inventados.
- El mismo PDF produce siempre el mismo resultado.
- No se infieren ni completan datos ausentes. Cualquier contenido dudoso produce un error claro, sin carga parcial.
- Se prueban archivos inválidos, dañados, de formato inesperado y de 10 MB.
- Se respetan límites de tiempo y memoria y se liberan los recursos.
- Las pruebas pasan también en el entorno desplegado.
- Todo cambio en un parser o en sus dependencias repite las pruebas completas. Un formato nuevo de la distribuidora se incorpora al conjunto de pruebas.

### 7.2. Contrato FC

Devuelve fecha de lista, tasa, nombre documental pdfName (en mayúsculas), identidad sourceName (sección 7.4), nombre formateado displayName (sección 7.5) y boxPriceBs.

Catálogo, compra y factura usan pdfName, nunca displayName como reemplazo del nombre documental. Los precios ya están en Bs y corresponden al precio por caja. Ante productos duplicados prevalece el último. La fecha debe ser válida.

### 7.3. Contrato W&E

Devuelve sourceName (nombre documental en mayúsculas), normalizedName (identidad según la sección 7.4), category, retailPrice, price2, price3, discountPercent, tasa, diagnósticos y procedencia. retailPrice contiene usd y bs; price2 y price3 contienen usd, bs, quantity y sourceUnit. documentDate es null.

DETAL procede de retailPrice: no se deriva de Precio 2 ni de Precio 3. Se requieren los tres precios válidos; un Precio 3 ausente no es una variante opcional. Precios inválidos, duplicados normalizados y contenido sin clasificar producen rechazo. No se aplican cargas parciales W&E.

### 7.4. Normalización de identidad

La identidad de producto se calcula a partir del nombre documental y se combina siempre con la distribuidora; nunca se usa solo el texto. Pasos en este orden, iguales para FC y W&E:

1. Normalizar Unicode a NFC.
2. Cambiar `´` y `’` por el apóstrofo `'`.
3. Pasar a mayúsculas.
4. Colapsar espacios múltiples y recortar los extremos.
5. Cambiar la coma decimal entre dígitos por punto (`1,5` pasa a `1.5`).

No se quitan tildes ni la Ñ, ni signos, ni el formato de empaque (por ejemplo `X 24 UNI`). No se unen nombres parecidos: `1.5 LT` y `1.5LT` son identidades distintas. Una reescritura del nombre más allá de estos pasos crea otro producto y el anterior puede quedar Sin precio en Mi Tienda (sección 8).

Duplicados normalizados: en FC prevalece el último; en W&E se rechaza la carga completa.

### 7.5. Nombres: pdfName y displayName

- pdfName: nombre documental con espacios colapsados y en mayúsculas. Es la única transformación. Conserva los puntos y las comas decimales tal como vienen en el PDF.
- displayName: igual que pdfName, pero con la coma decimal entre dígitos convertida en punto y `´` convertido en `'`.
- Los nombres de producto se muestran siempre en mayúsculas en Catálogo, Mi Tienda, compras, consultas, facturas y constancias.
- Los nombres personalizados de Mi Tienda y los nombres manuales de consulta se guardan en mayúsculas en el servidor.
- Las medidas conservan su punto en todos los casos; nunca se eliminan ni se reemplazan puntos decimales.
- Los nombres de lista (por ejemplo Compra del dd/mm/aaaa) no son nombres de producto y no se fuerzan a mayúsculas.

| Nombre en el PDF | pdfName | displayName |
|---|---|---|
| `JUGO FRUTYS NARANJA 1,5 L X 12 UNI` | igual | `JUGO FRUTYS NARANJA 1.5 L X 12 UNI` |
| `COCA COLA 1.5L X 6 UNI` | igual | igual |
| `PEGA EN BARRA OFFI-ESCO 40g` | `PEGA EN BARRA OFFI-ESCO 40G` | igual |
| `GALLETA MARA´S FRESA 108G UNIDAD` | igual | `GALLETA MARA'S FRESA 108G UNIDAD` |
| `DETERGENTE EN POLVO 3B 1Kg` | `DETERGENTE EN POLVO 3B 1KG` | igual |

No se corrigen errores de la distribuidora (por ejemplo `COCA COLA 1.25ML X 6 UNI`): se conservan tal cual.

### 7.6. Fecha FC

La fecha documental FC debe ser una fecha de calendario válida en formato dd/mm/aaaa y no puede ser posterior a mañana en America/Caracas. No hay límite hacia atrás: una fecha anterior al catálogo vigente exige la confirmación de la sección 9. Cualquier otro caso rechaza la carga sin completar ni inferir datos.

### 7.7. Pendiente antes de construir

- Conjunto acordado de PDF reales y resultados esperados revisados manualmente (sección 7.1).
- Observaciones de referencia, no sustituyen la validación: el PDF FC de ejemplo contiene 1.223 productos en 23 páginas y el PDF W&E de ejemplo unas 1.230 filas candidatas, sin duplicados normalizados en ninguno; el W&E mezcla minúsculas en unidades (`56cm`, `40g`, `1Kg`) y usa comillas.

## 8. Identidad de productos entre cargas

Se utiliza la identidad normalizada del parser correspondiente y la distribuidora. No hay coincidencias aproximadas, fusión por similitud ni asociación manual en esta versión.

Si coincide la identidad, se conserva el producto, nombre personalizado, configuración y posición, aunque cambie su nombre documental. Si desaparece y reaparece con esa identidad, recupera precio vigente sin perder configuración. Si el cambio de nombre genera otra identidad, se crea otro producto; el anterior puede permanecer Sin precio en Mi Tienda.

## 9. Importación de PDF

Solo PDF, máximo 10 MB. Se valida el archivo y se ejecuta el parser de la distribuidora elegida. FC exige fecha, tasa y productos válidos. W&E exige su contrato válido, tasa y productos; no exige fecha documental.

Flujo: iniciar carga, subir el archivo a la API autenticada, que lo guarda en carpeta privada, confirmar recepción, procesar en servidor, validar resultado, persistir catálogo versionado y aplicar o solicitar confirmación cuando corresponda. Se muestra progreso y resultado sin fingir porcentajes de análisis no disponibles.

Reglas:

- PDF idéntico al vigente: mostrar Este PDF ya es el catálogo vigente, sin crear otra carga.
- FC con fecha posterior: aplicar si el parser lo acepta.
- FC distinto con igual fecha: pedir confirmación de reemplazo.
- FC anterior: pedir confirmación indicando que reemplazará el catálogo por uno anterior.
- W&E distinto: aplicar si es válido, sin comparar fechas documentales.
- Cancelar confirmación: mantener vigente y registrar No aplicada.
- Fallo de parser o procesamiento: Fallida y catálogo anterior intacto.
- Solo una carga en curso por distribuidora para todos los usuarios. Otra solicitud muestra Ya hay una carga en curso para esta distribuidora.
- Se permiten cargas concurrentes de distribuidoras diferentes.
- Después de que el servidor reciba el archivo y acepte su procesamiento, abandonar la pantalla no cancela el trabajo. El resultado se consulta al regresar. Esto exige procesamiento recuperable; no una tarea suelta dependiente de mantener la pestaña abierta.
- Cerrar antes de terminar la subida no garantiza recepción ni procesamiento.

Aplicar una carga no deja estados parciales. Confirmaciones se revalidan contra el estado vigente del servidor. Los bloqueos se recuperan ante fallos para no dejar una distribuidora permanentemente ocupada.

## 10. Monedas, tasa y precios documentales

FC lee precios en Bs. W&E lee USD y el parser convierte cada precio con la tasa del propio PDF, conserva originales y entrega importes Bs redondeados a dos decimales, mitad hacia arriba. La aplicación no reconvierte los campos bs.

La tasa debe ser positiva y documental. No se consulta una tasa externa para sustituirla.

La etiqueta VES/USD de una línea de compra es independiente de la moneda de origen del PDF:

- VES: su importe en Bs participa en el total Bs.
- USD: solo etiqueta y exclusión del total Bs; no provoca ninguna conversión.

En FC no se inventa un importe USD al cambiar la etiqueta. En W&E la referencia USD original puede mostrarse como dato documental, sin que la etiqueta altere precio ni fórmula. No se incorpora un total monetario USD.

El descuento W&E es informativo: nunca se aplica a cálculos.

## 11. Fecha documental W&E

W&E no tiene fecha de lista impresa. No se infiere del nombre, metadatos, fecha de importación ni otra fuente; no se pide al usuario. No se muestra campo, guion, mensaje Sin fecha documental ni marcador equivalente en pantallas o documentos finales.

La fecha/hora de importación y finalización son datos diferentes y sí se conservan y muestran donde corresponda. FC conserva y muestra su fecha documental según cada contexto.

## 12. Catálogo

Solo productos de la carga vigente. El nombre principal es siempre el original del PDF, en mayúsculas (sección 7.5). No lo sustituye el nombre de Mi Tienda.

FC muestra precio por caja Bs, comparación cuando corresponde, pertenencia a Mi Tienda y acciones Agregar a mi tienda y Agregar a lista.

W&E muestra DETAL, Precio 2, Precio 3, cada importe Bs y su USD original entre paréntesis, cantidades documentales de Precio 2/3, descuento como etiqueta y referencias por unidad y venta cuando la configuración permita calcularlas. No utiliza indiscriminadamente la etiqueta Por caja. Los datos se agrupan con claridad por variante y sin recortes.

Si faltan unidades configuradas, se muestra el precio documental y el mensaje Configura las unidades para calcular el precio unitario y de venta. No se inventa un divisor ni se copian automáticamente las cantidades documentales. Esta regla sustituye la obligación anterior de mostrar un cálculo numérico sin configuración.

## 13. Comparación de precios e historial

En ambas distribuidoras se compara contra el catálogo vigente inmediatamente anterior al reemplazo, incluso si se ha confirmado aplicar un FC con fecha documental más antigua. Si el producto no estaba en ese catálogo anterior, no hay comparación.

Se compara el importe documental en Bs, no el precio de venta configurado en Mi Tienda. FC compara precio por caja. W&E compara DETAL con DETAL, Precio 2 con Precio 2 y Precio 3 con Precio 3, independientemente. Incluye cambios causados por la tasa aunque el USD original no varíe.

Si sube: badge ↑ Subió y texto Antes: [importe anterior en Bs] a su lado. Si baja: ↓ Bajó y Antes: […]. Precio actual principal; anterior secundario legible. Sin cambio o sin referencia comparable: no badge ni Antes.

En W&E, si cambia quantity documental de Precio 2 o Precio 3, no se compara el importe total como subida/bajada: se muestra Cambió la presentación y las cantidades anterior y actual. Las unidades manuales no afectan esta detección. DETAL no recibe una cantidad documental ficticia.

El historial muestra archivo, momento, cuenta responsable, estado y resultado, tasa y cantidad leída; fecha documental solo FC. Los usuarios autorizados pueden descargar originales privados mediante acceso temporal. Se conservan cargas anteriores, documentos y originales; no hay borrado manual en esta versión. No hay botón Restaurar: para volver a uno anterior se vuelve a subir el PDF y se siguen las reglas de importación.

## 14. Mi Tienda: valores, fórmulas y edición

### 14.1. Valores iniciales y restricciones

Nombre inicial: original del PDF en mayúsculas, editable y guardado siempre en mayúsculas. Unidades FC: sin configurar. Unidades DETAL, Precio 2 y Precio 3 W&E: sin configurar e independientes. Porcentaje inicial: 0%.

El precio documental nunca se edita manualmente. Ayuda: El precio se toma del PDF vigente de la distribuidora.

Se editan nombre, unidades, porcentajes y posición. Unidades enteras positivas; sin configurar es válido, cero o negativo no. Porcentajes no negativos, hasta dos decimales. Los límites superiores técnicos se documentarán en el contrato de validación de implementación, sin asumir un margen comercial máximo no aprobado.

En Mi Tienda, los productos pueden reordenarse mediante arrastre desde un asa, con flechas Subir/Bajar como alternativa accesible.

FC permite añadir y quitar porcentajes por producto. Inicia con uno de 0%; cada porcentaje produce un precio independiente y utiliza las mismas unidades configuradas de ese producto. No se suman ni encadenan porcentajes.

W&E tiene tres campos: DETAL, Precio 2 y Precio 3, cada uno con porcentaje y unidades propios. Modificar, guardar, recargar o restablecer uno no cambia otro. Las unidades manuales no sobrescriben quantity del parser; DETAL no recibe una cantidad documental inventada.

### 14.2. Fórmulas comunes

Stock asignado significa unidades configuradas manualmente. No es inventario ni existencias disponibles. La app no incorpora gestión de inventario.

Para cada campo, P es el precio documental Bs correspondiente, U sus unidades configuradas y p su porcentaje:

Precio unitario base = P / U.
Precio unitario de venta = [P × (1 + p / 100)] / U.

Es recargo porcentual sobre costo; no margen calculado sobre precio de venta. U se divide una sola vez. No se redondea primero el precio unitario base para obtener el precio de venta: se usa la fórmula completa y se redondea su resultado al final.

FC usa boxPriceBs. W&E usa retailPrice.bs para DETAL, price2.bs para Precio 2 y price3.bs para Precio 3. Cada precio de venta es independiente.

Precios calculados se muestran con dos decimales, mitad hacia arriba. Dinero se calcula con aritmética decimal exacta, no aproximaciones binarias como fuente de verdad.

Sin U configurado se conserva precio documental, pero no se calcula base/venta de ese campo. No impide comprar.

### 14.3. Restablecimiento

Restablecer nombre vuelve al nombre documental disponible. Restablecer unidades las deja sin configurar. Restablecer porcentaje vuelve a 0%. En W&E afecta solo al campo correspondiente. No modifica datos documentales, cantidades de compra ni cierres. No hay botón Restablecer todo en esta versión.

### 14.4. Persistencia y retirada

Producto ausente del catálogo vigente: permanece Sin precio con configuración conservada. No se puede añadir a compra; sí a consulta. Al reaparecer con identidad igual recupera precio.

Quitar de Mi Tienda no borra líneas existentes ni la configuración histórica recuperable. Volver a agregar la misma identidad recupera nombre personalizado, unidades y porcentajes. La confirmación explica esto.

Renombrar actualiza consultas abiertas vinculadas. Quitar conserva en ellas el último nombre conocido. No afecta compras, que usan el catálogo. Si identidades distintas pasan a mostrar el mismo nombre, no se fusionan ni borran líneas preexistentes. Los cierres nunca cambian.

## 15. Búsqueda y contadores

Filtrado al escribir, sin distinción de mayúsculas ni tildes, con múltiples palabras en cualquier orden y normalización de espacios para comparación. Conservar siempre el nombre documental para mostrar.

Catálogo: nombre documental y forma normalizada. Mi Tienda: personalizado y documental asociado. Buscador de compra: solo catálogo vigente. Buscador de consulta: Mi Tienda y adición manual.

Productos en resúmenes significa líneas de cada sección, no suma de cantidades ni grupos. Productos en USD significa líneas con esa etiqueta. En vinculadas se separan contadores de compra y consulta.

## 16. Listas y vista de Compras

Tipos: compra, consulta y vinculada. Estados: abierta/finalizada. Mostrar listas abiertas y finalizadas, nombre, tipo, estado, número de líneas, total Bs si hay compra, líneas USD y candado finalizado.

Creación ofrece Lista de compra y Lista de consulta de productos. Nombres iniciales Compra del dd/mm/aaaa y Consulta del dd/mm/aaaa, calculados en America/Caracas. Nombres de lista entre 1 y 100 caracteres; nombres personalizados entre 1 y 200. Se rechazan nombres vacíos tras quitar espacios sobrantes.

Listas abiertas se pueden renombrar y eliminar con confirmación. Finalizadas no se editan, reabren ni eliminan desde la app.

## 17. Compra: selección y cálculos

Agregar desde catálogo, Mi Tienda o buscador de compra requiere precio vigente. Siempre se usa nombre documental, nunca personalizado. Mi Tienda Sin precio no entra a compra.

La hoja de adición permite producto, cantidad, etiqueta VES/USD y variante. FC usa precio por caja. W&E permite las tres: DETAL, Precio 2 y Precio 3. La selección inicial W&E será Precio 2, conservando la recomendación original; VES será la etiqueta inicial. Se muestran los datos de la variante y sus cantidades documentales sin confundirlos con cantidades manuales.

Cantidad de compra: entero positivo; indica cuántas veces se compra la presentación documental de la variante. Ejemplo: Precio 2 corresponde a 6 unidades y cantidad solicitada 2 significa dos grupos de 6, no dos unidades individuales.

Importe de línea Bs = precio documental Bs de la variante × cantidad solicitada.

No se divide por unidades de Mi Tienda ni se aplican porcentajes de venta. Solo líneas VES suman al total Bs. Líneas USD conservan importe de referencia Bs y etiqueta visible, sin conversión ni total USD. Una compra con todas las líneas USD cumple las condiciones de compra y muestra total Bs cero; no se exige una línea VES.

Dentro de la lista pueden editarse cantidad, variante y etiqueta de su línea existente mientras esté abierta.

### 17.1. Duplicados de compra

Un producto solo puede existir una vez en la sección de compra de una lista, independientemente de variante o etiqueta. Intentar añadirlo otra vez se bloquea; no se agrega línea ni se incrementa cantidad. Mostrar: Este producto ya está en la lista. Para modificar su cantidad, edítalo directamente en la lista.

El mismo producto puede estar en otras listas o en consulta de la misma vinculada. La validación se garantiza también ante solicitudes simultáneas.

### 17.2. Resumen y orden

El resumen muestra total Bs, líneas de compra, líneas USD y Finalizar lista. La fijación del buscador de compra y la del resumen se controlan de forma independiente mediante las preferencias de la sección 17.3.

Reordenamiento con asa y flechas Subir/Bajar; se guarda todo o nada. En vinculadas el orden se limita a su sección.

### 17.3. Fijación opcional e independiente del buscador y del resumen

En Compras, al visualizar una lista de compra abierta o una lista vinculada abierta con sección de compra, estarán disponibles dos controles independientes:

- Mantener buscador fijo.
- Mantener resumen fijo.

Ambos estarán activados inicialmente. Se permiten las cuatro combinaciones: ambos fijos, solo el buscador fijo, solo el resumen fijo o ninguno fijo. Cambiar uno no modifica el otro.

Con Mantener buscador fijo activado, el buscador de compra permanece accesible durante el desplazamiento de los productos. Al desactivarlo, participa en el desplazamiento normal del contenido y puede salir de la pantalla, sin desaparecer permanentemente ni perder funcionalidad.

Con Mantener resumen fijo activado, la tarjeta de resumen permanece accesible durante el desplazamiento, incluidos total Bs, contadores y Finalizar lista. Al desactivarlo, participa en el desplazamiento normal del contenido y puede salir de la pantalla; se vuelve a acceder a ella desplazándose hasta su ubicación. No se ocultan sus datos ni se elimina la acción de finalizar.

Los controles estarán claramente identificados y podrán cambiarse en cualquier momento desde un acceso de opciones de la vista que permanezca accesible aunque el buscador o el resumen hayan salido de la pantalla. Los cambios se aplican sin recargar la vista, alterar la lista ni perder ediciones en curso. Cuando ambos elementos estén fijos, no se superponen entre sí ni con otras barras.

Las dos preferencias se guardan por separado en el navegador o instalación de la PWA correspondiente y se conservan entre aperturas. Son preferencias locales de interfaz, comunes a FC y W&E en ese contexto: cambiar de distribuidora conserva ambas elecciones. No se guardan como configuración de una lista ni modifican la vista de otros usuarios o dispositivos. No se presupone sincronización entre el navegador y una instalación de la PWA; si no hay preferencias guardadas, ambas comienzan activadas.

Se aplican a las listas de compra abiertas y a la sección de compra de las vinculadas abiertas, incluso cuando esa sección esté vacía. No modifican la fijación del agregador o resumen de consulta, la búsqueda de Mi Tienda/Catálogo ni las vistas finalizadas. La preferencia local no habilita edición offline ni modifica las reglas de conexión y autorización.

## 18. Consultas

Sin total monetario, sin exigencia de catálogo activo ni precios. Acepta productos de Mi Tienda incluso Sin precio y productos manuales. No requiere crear un producto de catálogo para registrar un manual.

Cantidad referencial entera positiva, inicialmente 1. Nombre de Mi Tienda mientras exista vínculo; manual si se escribe. Se conserva respaldo de nombre para retirada de la entrada de tienda. Resumen con líneas a consultar y Finalizar consulta, sin total Bs.

Buscador/agregador fijo: buscar en Mi Tienda o escribir un elemento manual. Ofrecer Agregar “[texto]” cuando corresponda.

### 18.1. Duplicados y edición

Bloquear el mismo producto de tienda ya presente en esa sección. Para nombres manuales y coincidencia manual/tienda se compara ignorando mayúsculas, tildes y espacios sobrantes. Nombres solo parecidos no se unen. Editar un nombre manual no puede crear duplicado.

No se suman cantidades al añadir. Alerta: Este producto ya está en la consulta. Para modificar su cantidad, edítalo directamente en la lista.

Cambios posteriores de nombre en Mi Tienda no fusionan identidades distintas ya presentes. Las reglas de adición no eliminan líneas existentes.

## 19. Vinculación y movimiento

Compra abierta incluye Vincular a lista de consulta de productos y consulta abierta Vincular a lista de compras. Solo misma distribuidora, abiertas y tipos compatibles. Seleccionar compatible o crear una si no hay. Pedir confirmación explícita de fusión.

Se convierten en una sola lista con secciones independientes. Las listas previas no continúan como objetos operativos independientes. Mantener íntegros sus elementos. Nombre resultante: el de la compra, editable mientras abierta. No hay desvinculación en esta versión.

Una vinculada conserva ambas secciones aunque se vacíe una; no cambia automáticamente de tipo. Se permite el mismo producto en ambas. No se mezclan búsquedas, totales ni reordenamientos de las secciones.

Movimiento de compra a consulta para Sin precio: usar nombre de Mi Tienda si existe; si no, último documental conocido. Si ya existe en consulta conforme a sus reglas, bloquear el movimiento, no borrar la compra ni sumar cantidades.

## 20. Actualización de listas abiertas por nuevos PDF

Las compras abiertas siguen el catálogo vigente: actualizan nombre documental y precio de identidades reconocidas. Conservan cantidad, variante y etiqueta. Avisar de actualización sin pedir confirmación por producto.

Si desaparece un producto, conservar línea Sin precio y bloquear cierre de compra. Ofrecer quitar o mover a consulta con las reglas anteriores. No cambiar variantes silenciosamente. El contrato W&E actual no admite éxito con modalidades ausentes.

Si cambia el catálogo mientras se confirma finalizar, detener el cierre, actualizar información y solicitar nueva confirmación. Las listas finalizadas son inmunes a cambios de catálogo y Mi Tienda.

## 21. Finalización permanente

Toda finalización requiere confirmación explícita. Debe ser transaccional, idempotente y coordinada con activación de catálogo y edición de listas. Nunca genera cierres parciales o documentos duplicados.

Una lista totalmente vacía no finaliza: Añade al menos un producto para finalizar.

Compra con elementos exige carga activa y precio vigente para todos. Capturar nombres documentales, variantes, cantidades, etiquetas, precios, importes, tasa, fecha documental solo FC, fecha/hora de cierre y total Bs.

Consulta con elementos finaliza sin catálogo ni precios. Capturar nombre final de tienda o manual/respaldo, cantidades referenciales y momento de cierre.

Vinculada:
- Ambas secciones con contenido: cerrar juntas, factura y constancia.
- Solo compra: exigir sus reglas y generar solo factura.
- Solo consulta: sin exigencia de catálogo/precios, generar solo constancia.
- Ambas vacías: bloquear.

Cada sección final se ordena alfabéticamente por el nombre capturado de su propia regla. Compra usa documental; consulta tienda/manual/respaldo. No se mezcla el orden de secciones. Ordenar para el cierre no altera la regla de reordenamiento de la edición abierta.

Snapshot independiente de futuras tablas mutables. No se permite editar, reabrir o eliminar desde la app, ni al propietario. Corregir implica crear una lista nueva y conservar el original.

## 22. Facturas y constancias

Son documentos internos de la bodega, no facturas fiscales emitidas por el distribuidor. Vista permanente, identificador único visible, impresión limpia y descarga directa PDF para cuentas autorizadas. Fechas y horas mostradas en America/Caracas.

Factura: nombre, identificador, momento final, distribuidora, tasa capturada, fecha documental FC, líneas ordenadas y total Bs. W&E incluye variante, referencia USD original, precio Bs, cantidad, etiqueta e importe Bs de línea. FC no genera USD convertido por la etiqueta. Líneas USD visibles, excluidas del total.

Constancia: nombre, identificador, momento final y líneas/cantidades referenciales; sin total monetario.

Vinculada con ambas secciones: un PDF con factura y constancia separadas, cada sección comienza en página nueva. Si hay una sola con contenido, descargar solo su documento.

PDF se genera exclusivamente desde snapshots. Si falla la generación o descarga, reintentar sin repetir el cierre ni duplicar registros.

## 23. Concurrencia y datos compartidos

No sobrescribir silenciosamente cambios guardados por otra sesión. Una edición sobre versión antigua se rechaza con aviso y actualización antes de continuar. Esto aplica especialmente a listas, orden y configuración compartida.

Finalizar bloquea para todos. Activar PDF cambia catálogo para todos. Dos adiciones simultáneas del mismo producto a una compra producen una sola línea y una alerta para la otra. Dos intentos de cerrar producen el mismo cierre, no dos documentos.

Ante respuesta perdida se consulta el estado real antes de repetir una operación irreversible. Botones bloqueados durante ejecución no sustituyen la protección del servidor.

## 24. Layout móvil, interacción y accesibilidad

Encabezado, selector, pestañas, búsqueda de Mi Tienda/Catálogo y barras de contexto permanecen accesibles al desplazar contenido. El agregador y el resumen de consulta en listas abiertas mantienen su comportamiento fijo. En las listas de compra abiertas y en la sección de compra de las vinculadas abiertas, la permanencia del buscador de compra y del resumen durante el desplazamiento depende, por separado, de las preferencias de la sección 17.3; desactivar su fijación permite que salgan de la pantalla mediante el desplazamiento normal y no constituye un incumplimiento de accesibilidad.

El resumen y la acción principal no se recortan ni quedan tapados por barras cuando están visibles, tanto en modo fijo como en desplazamiento normal. El acceso a los dos controles de fijación permanece disponible en ambos modos.

En listas largas se desplaza el contenido. En listas cortas el resumen se muestra completo. En pantallas de poca altura o teclado abierto se pueden compactar barras para mantener accesibles acciones esenciales, sin ocultar información de manera irrecuperable. Probar áreas seguras, orientación, ampliación de texto y teclado.

W&E agrupa variantes, descuentos, referencia USD, unidades y venta con jerarquía legible. No depender solo de color para distinguir subida/bajada o compra/consulta. Diálogos y controles deben permitir navegación accesible; reordenamiento incluye flechas además del arrastre.

Finalizadas pueden usar vista tradicional sin buscador de edición. Toda eliminación, fusión o cierre pide confirmación clara.

## 25. PWA y conexión

PWA instalable obligatoria en teléfonos y navegadores compatibles. Icono y nombre propios, lanzamiento desde pantalla de inicio y modo independiente sin barra habitual del navegador donde sea compatible. Misma aplicación, base y funciones, no copia ni app nativa separada.

Instrucciones de instalación por plataforma; no prometer un mismo botón automático universal. No exige publicación en tiendas. La sesión persistente se prueba también en modo instalado; no se presupone compartir sesión con el navegador.

Primera versión conectada: no hay edición offline ni cola de escrituras para sincronización posterior. Sin conexión con el servidor mostrar aviso claro y Reintentar. La aplicación sigue disponible dentro de la bodega aunque no haya internet, mientras la laptop y la red local estén encendidas. Nunca indicar guardado si no hay confirmación real. La caché de recursos para abrir o mostrar aviso no equivale a una copia offline editable de datos de negocio.

La PWA solo se instala y registra su service worker sobre HTTPS (sección 29.4). Una instalación realizada desde un origen no comparte datos ni sesión con otra desde otro origen; se documenta una dirección principal de instalación.

## 26. Textos y estados funcionales

Estados de carga con esqueletos o progreso apropiado, error claro, Reintentar y botones bloqueados durante operación. Errores y vacíos respetan tema y contexto.

Vacíos:
- Mi Tienda: Aún no tienes productos en tu tienda — Ver todos los productos.
- Catálogo FC: Aún no has cargado ninguna lista de precios. Carga el PDF de tu distribuidor para ver los productos — Cargar PDF.
- Catálogo W&E: Aún no has cargado ninguna lista de precios de La Mano de Dios - W&E. Carga el PDF de La Mano de Dios - W&E para ver los productos — Cargar PDF.
- Compras: Aún no tienes listas. Crea una lista de compra o una lista de consulta para preparar tu próximo pedido.
- Consulta: Esta consulta está vacía. Agrega productos desde Mi Tienda o escríbelos manualmente.

Selector: Cambiar de distribuidora. Creación: Nueva lista — Elige el tipo de lista que quieres crear. Confirmación: Lista creada.

Compra: Buscar en el catálogo; Añadir producto; Agregar producto; Agregar; Producto agregado a la lista.
Consulta: Buscar producto o escribir uno nuevo; Agregar “[texto]”; Agregar producto a la consulta; Producto agregado a la consulta.

Sin precio al añadir: Este producto está sin precio y solo puede agregarse a una lista de consulta.
Sin precio al cerrar: Hay productos sin precio en la sección de compra. Quítalos o muévelos a la sección de consulta para poder finalizar.
Movimiento: Mover a consulta; Producto movido a la consulta.

Vinculación: Vincular lista — Elige la lista que quieres vincular. Sin compatibles: No tienes listas de consulta abiertas / No tienes listas de compra abiertas; ofrecer crear. Confirmación nombra ambas y explica que serán una sola con secciones separadas. Resultado Listas vinculadas; fallo No se pudieron vincular las listas.

Finalizar consulta: ¿Finalizar la consulta? Se bloqueará “[nombre]” y se guardará la constancia. Ya no podrás editarla. Cancelar / Finalizar. Consulta finalizada.
Finalizar vinculada: explicar qué secciones con contenido se cierran y qué documentos se generan; no prometer documento de sección vacía. Resultados Lista finalizada, Factura generada y/o Consulta registrada según corresponda.

## 27. Operaciones funcionales del servidor

Acceso: verificar identidad y autorización, identificar propietario, autorizar correo Gmail, listar permisos y retirar acceso; recuperación de contraseña e invalidación de sesiones según el flujo de autenticación, sin perder la comprobación de autorización vigente en cada solicitud.

Por distribuidora: obtener/asegurar configuración; listar historial; iniciar y confirmar subida; procesar y aplicar carga; confirmar reemplazo FC; consultar resultado; descargar original privado.

Catálogo: listar vigente y obtener producto e historial de precios. Tienda: listar, agregar, editar sin precio manual, restablecer campo, quitar conservando configuración y reordenar.

Listas: listar, crear compra/consulta, detalle, renombrar/eliminar abiertas, agregar/editar/quitar elementos, manuales de consulta, mover a consulta, reordenar por sección, vincular y finalizar. Documentos: listar, consultar, imprimir y descargar desde snapshots.

Todas las operaciones protegidas validan autorización en servidor. Las operaciones de negocio validan además distribuidora, pertenencia, estado, versión y reglas de duplicado. Descargas y URLs temporales no eluden permisos.

## 28. Checklist de aceptación

### Acceso y datos comunes
- Propietario autoriza y retira Gmail concretos; otros no administran accesos.
- Autenticación sin autorización no permite datos, escrituras ni archivos.
- Google (cuando haya internet) y correo/contraseña corresponden a una misma identidad vinculada, sin cuentas operativas ni espacios duplicados.
- Flujo OAuth de Google con callback aceptado por Google y sesión persistente, también probado en la PWA; si la URL de Funnel no es aceptada, la app opera sin Google.
- Secretos OAuth, clave de cookies y demás secretos no llegan al navegador.
- Ingreso manual funciona con y sin internet en la red local; la recuperación de contraseña por correo funciona con internet; no se solicita la contraseña de Google.
- Usuarios autorizados comparten toda la operación y datos.
- Persistencia, recuperación, cierre local y retirada de acceso probados.

### Despliegue y parsers
- Servidor en la laptop configurado según la sección 29.2 y acceso HTTPS local con certificado raíz instalado en los dispositivos.
- PDF de hasta 10 MB subidos a la API y guardados en carpeta privada segregada, con límite de tamaño aplicado en el servidor.
- **Parsers FC y W&E construidos y 100% validados según la sección 7.1, también en el servidor real (laptop de 2 GB de RAM).**
- Dependencias de Python limitadas a bottle y pypdfium2 con versiones fijadas y hashes; cualquier cambio repite las pruebas completas.
- Trabajo persistido y recuperable; abandonar la pantalla o interrumpir una ejecución no deja bloqueos permanentes.
- La autenticación propia conserva ingreso manual y formularios de negocio, sin habilitar precios manuales.
- Copias de seguridad programadas con prueba de restauración superada.

### Normalización y nombres
- La identidad sigue exactamente las reglas de la sección 7.4 y una cadena de pruebas cubre cada paso.
- Todos los nombres de producto en Catálogo, Mi Tienda, compras, consultas, facturas y constancias están en mayúsculas.
- Las medidas conservan su punto; displayName convierte la coma decimal en punto y pdfName la conserva tal como viene.
- Los nombres personalizados y manuales se guardan en mayúsculas en el servidor, no solo en la interfaz.
- Fecha FC inválida o posterior a mañana (America/Caracas) rechaza la carga.

### Aislamiento
- Ninguna lectura, escritura, búsqueda, caché, relación o archivo cruza FC/W&E.
- Cambiar contexto no arrastra datos visuales ni detalles de listas.
- Preferencia última distribuidora por dispositivo y primera FC.

### Parsers e importación
- Cada parser cumple su contrato (secciones 7.2 y 7.3).
- FC usa pdfName para documental, no displayName.
- W&E conserva DETAL real, los tres precios, quantities, tasa y descuento.
- No se duplica conversión ni aplica descuento.
- W&E sin fecha ni marcador de ausencia en pantallas o documentos.
- PDF repetido vigente no crea carga; igual/anterior FC confirma.
- Fallo/cancelación no altera vigente; exclusión mutua por distribuidora.
- Trabajo aceptado por servidor continúa tras abandonar pantalla.

### Tienda y cálculos
- Sin precio manual; unidades iniciales vacías, porcentajes 0%.
- FC porcentajes independientes añadibles/eliminables.
- W&E unidades y porcentajes separados para cada campo incluso tras recargar, cambiar distribuidora o restablecer.
- Unidades enteras positivas; no división por cero; porcentajes no negativos hasta dos decimales.
- Fórmulas completas y redondeo final con pruebas de frontera.
- Quitar/reagregar conserva configuración; ausencia/reaparición respeta identidad.

### Compras y consultas
- Compra W&E permite DETAL, Precio 2 y Precio 3, etiqueta y cantidad de presentaciones.
- Precio documental por cantidad; Mi Tienda no modifica costo de compra.
- Etiqueta USD excluye total Bs sin convertir; todos USD permite total cero.
- Duplicado por producto bloqueado aunque cambie variante o etiqueta.
- Consulta sin catálogo/precios, manuales y normalización de duplicados.
- Renombrar manual no crea duplicado; cambios de tienda no fusionan identidades.
- Mover con duplicado conserva origen sin suma automática.
- Contadores son líneas; cantidades no se suman como productos.

### Vinculación y cierre
- Solo abiertas compatibles de misma distribuidora; fusión íntegra y sin desvincular.
- Nombre compra y dos secciones persistentes aunque se vacíen.
- Misma identidad permitida una vez en cada sección según sus reglas.
- Totalmente vacía bloquea; sección vacía no genera documento.
- Consulta sola finaliza sin catálogo; compra cumple sus requisitos.
- Orden alfabético separado; snapshot permanente e idempotente.
- Nuevos PDF o cambios de tienda no modifican cierres.

### Variación e historial
- Comparación contra vigente reemplazado, incluso al aplicar FC antiguo.
- Subida/bajada con Antes adyacente, sin indicadores si no hay comparación o cambio.
- W&E por variante Bs y tasa; cambio quantity muestra Cambió la presentación.
- Historial responsable/fecha/estado/resultado y originales privados.
- Sin borrado manual ni restauración desde historial.

### Documentos, concurrencia y móvil
- Vista, identificador, hora Caracas, impresión y PDF desde snapshot.
- Vinculada: secciones en páginas nuevas; reintento PDF no duplica cierre.
- Sin edición/reapertura/eliminación de finalizadas.
- Conflictos rechazan versión vieja; doble adición/cierre no duplica.
- Listas abiertas actualizadas y nueva confirmación si cambia catálogo al cerrar.
- Buscador de compra y resumen con controles de fijación independientes, ambos activados inicialmente; probar las cuatro combinaciones sin interferencia entre controles.
- Al desactivar cada fijación, el elemento participa en el desplazamiento normal, conserva sus datos y acciones y puede recuperarse mediante scroll; acceso a las opciones disponible aunque ambos estén fuera de pantalla.
- Preferencias locales separadas, persistentes entre aperturas y comunes a FC/W&E en el mismo navegador o instalación de la PWA, sin cambiar listas ni preferencias de otros usuarios o dispositivos.
- Fijación opcional aplicada a compras abiertas y sección de compra de vinculadas abiertas, incluso vacía; sin cambios en consultas, búsqueda de Mi Tienda/Catálogo ni finalizadas.
- Cambiar fijación no recarga la vista ni pierde ediciones; elementos fijos sin superposición. Barras/resumen sin recortes en listas cortas/largas en las cuatro combinaciones; teclado, áreas seguras y altura reducida probados.
- PWA instalada desde navegador, icono y modo independiente; prueba de sesión instalada.
- Sin edición offline ni falsos guardados; estados de error y reintento claros.

## 29. Exclusiones y aspectos técnicos posteriores

Fuera de esta versión: inventario real, espacios por usuario, roles operativos parciales, registro público autorizado automáticamente, edición manual de precios, asociación aproximada/manual de identidades, desvinculación, reapertura o eliminación de cierres, restauración desde historial, edición offline, publicación obligatoria en tiendas y emisión fiscal.

### 29.1. Stack tecnológico decidido

Decisión tomada el 26 de diciembre de 2026 según el criterio de la sección 1 (la opción más simple que cumple los requisitos, con el menor número de dependencias, incluidas las transitivas).

| Capa | Elección | Motivo |
|---|---|---|
| Frontend | HTML, CSS y JavaScript puro; PWA con manifest y service worker propios | Requisito del proyecto; sin framework ni empaquetador |
| API | Bottle (archivo único, sin dependencias fuera de la biblioteca estándar) | Mínima superficie de dependencias |
| Parser de PDF | pypdfium2 (sin dependencias obligatorias de ejecución) con agrupado propio de palabras y columnas por coordenadas | Permite extraer texto por región y rectángulos por posición |
| Base de datos | SQLite en modo WAL (`sqlite3` de la biblioteca estándar) | Menos de 10 usuarios, una sola máquina, 2 GB de RAM |
| Dinero | `decimal` de la biblioteca estándar, importes guardados como enteros (céntimos) | Aritmética exacta con redondeo mitad hacia arriba |
| Contraseñas | `hashlib.scrypt` con sal y parámetros por usuario | Sin dependencias |
| Sesiones | Tabla en SQLite y cookie firmada (`secrets`, `hmac`) | Invalidables desde el servidor |
| PDF de facturas y constancias | Escritor de PDF propio (texto y tablas) | Elección del propietario; sin dependencias |
| HTTPS local | Caddy con `tls internal` (binario externo) | Contexto seguro para la PWA sin dominio |
| Acceso remoto | Tailscale Funnel (binario externo) | Sin comprar dominio |
| Copias de seguridad | `.backup` de SQLite programado, más una copia fuera de casa | Regla 3-2-1 |

Dependencias de Python de terceros: bottle y pypdfium2. Total con transitivas: 2. pypdfium2 incluye en su paquete el binario nativo de PDFium. Se requiere Python 3.11 o superior. Las versiones se fijan en un archivo de bloqueo con verificación de hashes y se conservan copias locales de los paquetes para poder reconstruir el entorno sin internet.

Contingencia del parser: si pypdfium2 con el agrupado propio no alcanza la validación del 100% de la sección 7.1, se evaluará pdfplumber (siete paquetes con transitivas) antes de aceptar cualquier excepción. Contingencia del generador de PDF: si el escritor propio no supera sus pruebas, se evaluará reportlab (cinco paquetes en total con Pillow y charset-normalizer). Toda sustitución se documenta con su motivo.

### 29.2. Servidor y hardware

La aplicación completa (API, base de datos, archivos, trabajos y proxy) corre en una laptop dedicada, encendida 24/7, con 2 GB de RAM y SSD.

- Desactivar suspensión e hibernación y configurar la tapa para no hacer nada al cerrarse.
- Activar el encendido automático al volver la corriente si la BIOS lo permite.
- Limitar la carga de la batería (50% a 80%) o retirarla si está hinchada.
- Respaldo de energía también para el router.
- Preferir cable de red a Wi‑Fi.
- Activar archivo de intercambio (swap) en el SSD como red de seguridad.
- Ejecutar un solo trabajo de parser a la vez, en un proceso aparte que libere la memoria al terminar, aunque FC y W&E tengan cargas pendientes simultáneas.
- No exponer ningún puerto al exterior salvo el acceso remoto por Tailscale; nunca abrir puertos del router.

La laptop es un único punto de falla, sin redundancia. Por eso las copias de la sección 29.8 son obligatorias.

### 29.3. Base de datos

- `PRAGMA journal_mode=WAL`, `synchronous=NORMAL`, `busy_timeout` y `PRAGMA foreign_keys=ON` en cada conexión.
- Escrituras con `BEGIN IMMEDIATE` y transacciones cortas.
- Claves foráneas compuestas con la distribuidora para impedir relaciones cruzadas (sección 3).
- Restricciones `UNIQUE` para garantizar un solo producto por sección de compra, un solo cierre por lista y una sola carga en curso por distribuidora, también ante solicitudes simultáneas.
- Importes como enteros y cálculo con `Decimal`; nunca punto flotante binario como fuente de verdad.
- SQLite permite un solo escritor a la vez por archivo: es adecuado para menos de 10 usuarios simultáneos. Si el uso creciera a muchos escritores concurrentes, se reevaluará la base. El acceso a datos se mantiene aislado en un módulo para facilitar un cambio futuro.
- La base y la API viven en la misma máquina; el archivo no se coloca en un disco de red.

### 29.4. Red y acceso

- **Dentro de la bodega:** los teléfonos acceden por Wi‑Fi a la laptop. Caddy sirve HTTPS con su autoridad certificadora interna. El certificado raíz (`root.crt`) se instala una vez en cada dispositivo. En iPhone se instala el perfil y además se activa la confianza total en Ajustes > General > Información > Ajustes de confianza de certificados. En Android se instala como certificado de CA desde Seguridad > Cifrado y credenciales. Esta modalidad funciona sin internet.
- **Fuera de la bodega:** Tailscale Funnel publica una URL HTTPS `.ts.net` sin dominio propio. Es una función en beta, solo usa los puertos 443, 8443 y 10000, tiene límites de ancho de banda no configurables y su nombre queda en los registros públicos de transparencia de certificados. Requiere internet y que la laptop tenga conexión.
- Cloudflare Tunnel queda descartado mientras no exista un dominio propio.
- Sin internet, solo está disponible la dirección local. Sin luz en la laptop o en el router, la app no está disponible.
- Una PWA instalada desde un origen no comparte datos ni sesión con una instalada desde otro. Se define una dirección principal de instalación y se documenta para los usuarios.

### 29.5. Integración de autenticación

La autenticación es propia del servidor (sección 2.1). El correo y la contraseña son el método principal y funcionan con y sin internet dentro de la red local. Google OAuth es un método complementario y solo opera con internet.

- Google rechaza como URL de retorno las direcciones de red local; acepta `http://localhost` o una dirección `https://` con dominio público. Debe comprobarse antes de depender de él que Google acepta la URL `.ts.net` de Funnel. Si no la acepta, la app opera sin Google y no cambia ningún otro requisito.
- Se usa el flujo de código de autorización con PKCE y `state`. El token de identidad se recibe directamente del endpoint de Google por TLS; el servidor valida emisor, audiencia, vencimiento y correo verificado, y vincula por correo verificado a la identidad autorizada. Nunca se confía en un correo enviado por el navegador.
- La recuperación de contraseña por correo usa `smtplib` de la biblioteca estándar con un proveedor SMTP por definir y requiere internet.
- El Client Secret de Google, la clave de firma de cookies y demás secretos están en un archivo de configuración del servidor fuera del repositorio, con permisos restringidos, y nunca llegan al navegador.
- Las URL de retorno de desarrollo y producción son explícitas y no permiten redirecciones arbitrarias. Las respuestas privadas no se sirven como contenido público cacheable.

El cambio de autenticación no modifica los formularios de negocio ni la entrada manual de datos ya permitida: nombres, unidades, porcentajes, cantidades, etiquetas y elementos manuales de consulta. Se conservan todas sus validaciones y restricciones. No habilita precios documentales manuales, creación manual alternativa del catálogo ni edición de documentos finalizados.

### 29.6. Procesamiento de PDF y trabajos

- La subida de hasta 10 MB se hace directamente a la API, que verifica autenticación, autorización y distribuidora antes de aceptar el archivo, aplica el límite de tamaño en el servidor y lo guarda en una carpeta privada segregada por distribuidora. Ninguna ruta del disco es pública.
- Cada carga crea un registro en la tabla de trabajos con estados pendiente, aplicada, no aplicada y fallida. Un worker toma un trabajo a la vez con bloqueo con vencimiento, de modo que una distribuidora nunca queda ocupada para siempre ante un fallo.
- Los trabajos aceptados persisten y se recuperan tras reinicios o interrupciones, manteniendo el requisito de continuidad de la sección 9. No basta iniciar una tarea sin seguimiento al responder la solicitud HTTP.
- Antes de producción se prueba el flujo completo en la laptop real: subida, ejecución del parser, resultado persistido, aplicación transaccional y consulta posterior desde otra sesión, incluidos límites de tiempo y memoria con 2 GB de RAM y archivos de 10 MB.

### 29.7. Generador de PDF propio

Genera facturas y constancias exclusivamente desde los snapshots finalizados. Usa fuentes estándar de PDF con la codificación que soporta la Ñ. Como todos los nombres de producto están en mayúsculas y el acento suelto se convierte en apóstrofo ASCII, no se requieren fuentes incrustadas.

- Soporta texto, tablas con líneas ordenadas, totales y encabezado con identificador, momento de cierre en America/Caracas y distribuidora.
- Salto de página al iniciar la constancia en una vinculada con ambas secciones.
- Paginación correcta de listas largas.
- Pruebas obligatorias: tildes y Ñ, comillas y apóstrofos, nombres largos, documentos de una y de muchas páginas, y apertura del PDF en visores de Android, iOS y escritorio.
- Un reintento de generación nunca repite el cierre ni duplica registros.

### 29.8. Operación y recuperación

- Copias con la API de respaldo de SQLite (`.backup`), nunca copiando el archivo mientras se escribe, programadas con cron o equivalente.
- Regla 3-2-1: al menos una copia fuera de casa (almacenamiento remoto cifrado o disco USB rotado). Litestream es una opción para replicar de forma continua.
- Incluir en las copias la carpeta privada de PDF originales.
- Prueba de restauración antes de producción y de forma periódica.
- Aviso de fallo de copia (silencioso = inaceptable).
Antes de producción se documentarán límites técnicos superiores, retención operativa y backups, pruebas de restauración, navegadores objetivo y credenciales de recuperación del propietario. No se afirma conservación infinita por ausencia de borrado en la interfaz. Esos parámetros no incorporan funciones nuevas ni autorizan pérdida de documentos finales.

### 29.9. Pendientes

- Conjunto acordado de PDF reales con resultados esperados revisados a mano (sección 7.7).
- Comprobar que Google OAuth acepta la URL de Tailscale Funnel.
- Proveedor SMTP para la recuperación de contraseña, y confirmar si el propietario podrá emitir un código temporal de restablecimiento entregado manualmente para casos sin internet.
- Navegadores y versiones objetivo, límites técnicos superiores y retención operativa (sección 29.8).

## 30. Material de referencia y precedencia

Material de referencia: fc-especificacion.md, el código de parsers aportado anteriormente (solo como referencia de comportamiento) y los PDF de ejemplo 17-11-26.pdf (FC) y lista-de-precios-wye-07-11-26.pdf (W&E). Los PDF de ejemplo no establecen fecha documental W&E: su nombre de archivo no se interpreta como fecha.

Esta especificación sustituye las propuestas anteriores. No se consideran ejecutadas pruebas por el solo hecho de redactar este documento.

## 31. Registro de esta revisión

El 31 de octubre de 2026 se aprueba el ingreso con Google y con correo/contraseña, y conservar los parsers originales. Se mantienen los permisos, datos compartidos, entrada manual permitida y demás reglas funcionales. Esta revisión actualiza la especificación; no afirma que la integración, el despliegue o sus pruebas ya se hayan ejecutado.

El 22 de diciembre de 2026 se revisa lo anterior: los parsers pasan a construirse y validarse al 100%, y la tecnología queda por seleccionar. Esta revisión sustituye la decisión de conservar los parsers originales.

El 26 de diciembre de 2026 se cierra la selección tecnológica: servidor propio en laptop, Python con Bottle y pypdfium2, SQLite en modo WAL, escritor de PDF propio, Caddy y Tailscale Funnel, y autenticación propia con correo y contraseña como método principal y Google como complemento. Se aprueban las reglas de normalización de identidad, de pdfName y displayName (nombres siempre en mayúsculas y medidas con su punto) y de tolerancia de la fecha FC. Esta revisión no afirma que el despliegue ni las pruebas ya se hayan ejecutado.
