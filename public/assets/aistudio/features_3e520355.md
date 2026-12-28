# Anatomía de una feature

Una feature (funcionalidad o característica) en una dependencia o framework de código se compone de términos que describen su superficie pública (API), su arquitectura interna y su ciclo de vida, tanto en frontend como en backend.

## Índice

1. [Términos transversales](#1-términos-transversales-frontend-y-backend)
2. [Términos específicos de Frontend](#2-términos-específicos-de-frontend)
3. [Términos específicos de Backend](#3-términos-específicos-de-backend)

---

## 1. Términos transversales (Frontend y Backend)

Estos términos definen cómo se expone, configura y ejecuta una funcionalidad en cualquier librería o framework:

- **API pública / Public API:** El conjunto de elementos diseñados para que el desarrollador los consuma directamente.
- **Exports / Entrypoints:** Puntos de entrada del paquete (`import`, `require`, submódulos como `paquete/feature`).
- **Primitives (Primitivas):** Bloques de construcción de bajo nivel sobre los que se crean funciones más complejas.
- **Helpers / Utilities:** Funciones auxiliares para tareas repetitivas o transformación de datos.
- **Wrappers / Adapters:** Envoltorios que adaptan una librería externa o estandarizan su interfaz.
- **Plugins / Extensions / Add-ons:** Módulos acoplables que amplían las capacidades base del framework.
- **Hooks / Lifecycle Hooks:** Puntos de enganche que permiten ejecutar código en momentos específicos (inicialización, destrucción, antes/después de una acción).
- **Options / Config / Flags:** Parámetros de configuración que alteran el comportamiento de la feature (incluyendo Feature Flags o Toggles).
- **Types / Interfaces / Schemas:** Definiciones de contratos de datos (TypeScript, Pydantic, Zod, JSON Schema).
- **Decorators / Annotations:** Metadatos aplicados a clases, métodos o propiedades para modificar su comportamiento (`@decorator`).
- **Events / Emitters / Listeners / Callbacks:** Mecanismos de comunicación asíncrona o reactiva.
- **Deprecation / Breaking Changes:** Términos del ciclo de vida que indican si una feature va a desaparecer o cambiar de firma.

---

## 2. Términos específicos de Frontend

En el desarrollo de interfaces y cliente, las features suelen estructurarse mediante:

- **Components (Componentes):** Unidades visuales reutilizables (UI components, headless components, compound components).
- **Composables / Custom Hooks:** Funciones que encapsulan lógica con estado reutilizable (ej. `useState`, `useFetch`).
- **Directives:** Instrucciones especiales en el marcado/DOM (ej. `v-if`, `ngFor`, directivas de cliente/servidor como `'use client'`).
- **State / Stores / Signals:** Mecanismos de gestión y reactividad de datos en memoria.
- **Context / Providers:** Mecanismos para inyectar datos o dependencias en el árbol de componentes sin pasar props manualmente.
- **Props / Slots / Children:** Canales de entrada y composición visual de un componente.
- **Portals / Teleports:** Renderizado de elementos fuera de la jerarquía DOM actual.
- **Layouts / Pages / Views:** Estructuras de enrutamiento y presentación.
- **Hydration / SSR / SSG / Islands:** Estrategias de renderizado y ejecución entre servidor y navegador.
- **Loaders / Actions (Client-side):** Funciones vinculadas a rutas para precargar datos o manejar mutaciones de formularios.
- **Themes / Tokens / Variants:** Personalización estética y sistemas de diseño dentro de librerías UI.

---

## 3. Términos específicos de Backend

En el servidor, las features se orientan al procesamiento, seguridad, persistencia y transporte:

- **Middlewares / Interceptors:** Funciones que interceptan el flujo de petición/respuesta (request/response) antes o después del controlador.
- **Endpoints / Routes / Handlers / Controllers:** Puntos de exposición HTTP, WebSocket o RPC que reciben y responden solicitudes.
- **Services / Use Cases:** Capas que encapsulan la lógica de negocio pura.
- **Repositories / Models / Entities / ORMs:** Abstracciones para interactuar con bases de datos y mapear tablas a objetos.
- **Migrations / Seeders:** Herramientas para versionar esquemas de base de datos y poblar datos iniciales.
- **Dependency Injection (DI) / Containers:** Patrón y sistema para instanciar e inyectar servicios automáticamente.
- **Guards / Policies / Permissions / Scopes:** Reglas de autenticación y autorización (RBAC, ABAC, RLS).
- **Serializers / DTOs (Data Transfer Objects) / Validators:** Capas para validar entradas y formatear salidas.
- **Background Jobs / Workers / Queues / Cron:** Ejecución de tareas asíncronas, en segundo plano o programadas.
- **Drivers / Connectors / Clients:** Implementaciones específicas para comunicarse con servicios externos (caché, almacenamiento S3, SMTP, motores SQL).
- **Resolvers / Mutations / Subscriptions:** Términos propios de APIs basadas en esquemas (como GraphQL o tRPC).
