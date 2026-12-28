# Contrato HTTP

Base local: `http://localhost:3030`. Prefijo de API: `/v1`.

Header opcional para credenciales MCP por servidor: `X-MCP-Auth` (JSON, por ejemplo `{"mcp":"token"}`). Los turnos se transmiten como UI Message Stream del AI SDK. Los eventos de delegación usan SSE estándar.

## Identidad y autorización

Las rutas `/v1` asocian cada solicitud a una identidad. La URL de introspección y el mapeo del JSON de identidad se configuran de forma persistente y cifrada desde Administración → Auth (`runtime.config`), no mediante variables de entorno. Cuando hay URL, Runtime reenvía el Bearer opaco a ese endpoint con una solicitud GET y asigna la respuesta a `userId`, `email`, `name` y los claims opcionales de cuota según el mapeo configurado. `aiQuotaScopeId` identifica el ámbito compartido y cae a `userId` si no está disponible; `aiQuotaTokenLimit` y `aiQuotaPeriod` determinan el presupuesto compartido. Runtime no valida localmente firmas JWT. También acepta un token anónimo `anon:<uuid>` sin consultar el endpoint y usa esa identidad como ámbito, sin límite configurado.

La UI ofrece `/auth/session` para administrar una sesión de navegador:

| Método | Ruta | Body | Respuesta |
|---|---|---|---|
| `GET` | `/auth/session` | — | `{ authenticated: boolean }` |
| `POST` | `/auth/session` | `{ token: "<access token>", refreshToken?: "<refresh token>" }` | Valida por introspección y establece cookies HttpOnly. |
| `DELETE` | `/auth/session` | — | Elimina las cookies locales y vuelve al acceso anónimo; no revoca tokens en el proveedor. |

Las cookies `agent_runtime_access` y `agent_runtime_refresh` son `HttpOnly`, `SameSite=Lax`, `Path=/` y `Secure` en `NODE_ENV=production`; no exponen los tokens a JavaScript ni los persisten en Web Storage. La cookie refresh es opcional y solo se acepta si `authRefreshUrl` está configurada en Administración → Auth. Ante un access token vencido, Runtime envía el refresh token por POST al endpoint configurado, valida la respuesta mediante introspección y reemplaza ambas cookies con los tokens rotados. La UI envía las cookies automáticamente y conserva por separado su UUID anónimo en `localStorage`, así que cerrar la sesión autenticada no elimina ni cambia la sesión anónima. El cierre elimina solo las cookies de Runtime; no revoca la sesión del proveedor. Sirví la UI desde el mismo origen o desde otro origen del mismo sitio; para orígenes separados, permitilos mediante `CORS_ORIGIN` o `CORS_APP_DOMAIN`.

Sin URL de introspección, la API funciona en modo público: las solicitudes sin Bearer pueden acceder a `/v1` y reciben una identidad anónima aleatoria. Un Bearer opaco se rechaza con HTTP 401 (`Bearer authentication is not configured`), porque no puede validarse sin introspección. El Bearer `anon:<uuid>` sigue permitido y mantiene una identidad anónima estable; la UI nativa conserva ese valor en `localStorage`. Por tanto, dejar la URL vacía cambia la autenticación de todas las rutas `/v1`, no de una ruta aislada.

Un endpoint de introspección que rechace el token con HTTP 401/403 causa respuesta 401. Fallos de conexión, timeout (8 segundos), otros estados HTTP, JSON inválido o ausencia del campo configurado como `userId` causan 502. Las identidades válidas se almacenan en caché hasta 30 segundos; un cambio de URL o mapeo invalida esa caché.

### Cuotas compartidas de IA

La introspección puede devolver `aiQuotaTokenLimit` (entero no negativo) y `aiQuotaPeriod` (`daily`, `weekly` o `monthly`); un límite sin período se rechaza como respuesta inválida. Las ventanas de cuota siguen el calendario de Buenos Aires. Antes de cada llamada al modelo, Runtime reserva el estimado de entrada y el máximo de salida en PostgreSQL; los pasos de herramientas y el resumen de contexto se cuentan como llamadas separadas. Al terminar, registra los tokens reales informados por el proveedor y ajusta el contador. Los turnos simultáneos se coordinan con una reserva atómica compartida entre réplicas.

Cuando no queda saldo, el primer paso se rechaza con HTTP 429 antes de iniciar el stream; si un turno ya empezó y necesita otro paso, el stream se interrumpe con error. Los turnos/model calls en curso no se cancelan por llegar al límite. Fallos al reservar un presupuesto activo producen HTTP 503; fallos de liquidación interrumpen el stream para evitar pasos adicionales. La estimación de entrada (incluida imagen) no usa tokenizer del proveedor, así que puede haber un pequeño sobrepaso antes de bloquear nuevos pasos.

El uso se registra en `public.agent_usage_records` por llamada al modelo, con `userId`, `scopeId`, modelo, resultado, tokens, duración y fecha; no contiene mensajes. `public.ai_quota_buckets` conserva los contadores y `public.agent_usage_reservations` las reservas temporales. Los registros anteriores sin `scopeId` se conservan, pero no pueden atribuirse a un tenant.

| Método | Ruta | Body | Respuesta |
|---|---|---|---|
| `GET` | `/v1/ai-usage` | — | `{ period, startsAt, renewsAt, tokenLimit, usedTokens, reservedTokens, remainingTokens, lastUpdatedAt }` del ámbito de la identidad validada. No acepta `scopeId` del cliente. |

El acceso a todas las rutas `/admin` admite dos métodos independientes: (1) cuenta local de recuperación con HTTP Basic (`admin/admin` por defecto, configurable mediante `RUNTIME_ADMIN_USERNAME` y `RUNTIME_ADMIN_PASSWORD`), que sigue funcionando si falla o no está configurado el auth externo; y (2) Bearer validado por introspección cuya identidad figure en `runtime_admins`. La lista dinámica se guarda en PostgreSQL y se administra desde Administradores; la API impide revocar al último administrador. Los emails no otorgan acceso. Para inicializar la autenticación externa y dar de alta su primer usuario habitual, usá `npm run admin:bootstrap -w apps/api -- <verified-user-id> --introspect-url <url>`. La pestaña Auth permite probar la URL y el mapeo con un Bearer suministrado para la prueba; no guarda ese token. Se aceptan URL HTTP y HTTPS: quien despliega es responsable de elegir un transporte apropiado para su red. **Cambiá admin/admin antes de exponer Runtime y usá TLS**, porque las credenciales locales no dependen del proveedor externo.

El modo público no configura CORS automáticamente: para permitir llamadas desde una UI alojada en otro origen, configurá `CORS_ORIGIN` o `CORS_APP_DOMAIN`.

Las rutas administrativas están bajo `/admin` y tienen autorización propia. La UI y las rutas de administración no sustituyen la autenticación y autorización del sistema huésped.

## Conversaciones

| Método | Ruta | Body | Respuesta |
|---|---|---|---|
| `GET` | `/v1/conversations` | — | `{ items: Conversation[] }`; activas por orden manual, archivadas por actividad reciente (`?archived=true`). |
| `POST` | `/v1/conversations/:id/reorder` | `{ targetId: string, position: 'before' \| 'after' }` | Reordena dos conversaciones activas propias. |
| `POST` | `/v1/conversations` | `{ title?: string \| null, agentProfileId?: string \| null }` | 201 y conversación creada. Si se omite el perfil, usa el predeterminado para chats nuevos. |
| `GET` | `/v1/conversations/:id` | — | Conversación del usuario autenticado. |
| `PATCH` | `/v1/conversations/:id` | `{ title?, archived?: boolean, agentProfileId?: string \| null }` | Conversación actualizada. `agentProfileId: null` selecciona el predeterminado actual. |
| `DELETE` | `/v1/conversations/:id` | — | Archiva la conversación. |

`:id` es UUID. El título admite hasta 200 caracteres. El perfil queda asignado a la conversación y determina los turnos siguientes.

## Mensajes

| Método | Ruta | Body | Respuesta |
|---|---|---|---|
| `GET` | `/v1/conversations/:id/messages` | `?limit=1..100&beforeCreatedAt=...&beforeId=...` | Página cronológica `{ items, hasMore, nextCursor }`. Enviar juntos ambos campos del cursor. |
| `POST` | `/v1/conversations/:id/messages` | `{ text?: string, image?: string, images?: string[], files?: Array<{ dataUrl: string, mediaType: string, name: string }> }` | UI Message Stream. Acepta hasta 10 imágenes de 5 MiB cada una (JPEG, PNG, WebP o GIF) y hasta 5 archivos de 10 MiB (XLSX, DOCX, PDF) por mensaje; los adjuntos no se persisten y se marcan con una nota en el texto guardado. |

El texto puede tener hasta 100.000 caracteres. Enviar `model` en el body no está soportado: el modelo se obtiene del perfil asignado al hilo.

## Perfiles y modelos

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/v1/agent-profiles` | Lista perfiles activos disponibles para el usuario. |
| `GET` | `/v1/models` | Lista modelos habilitados y el modelo predeterminado. |

Las operaciones administrativas de perfiles están bajo `/admin/agent-profiles`. La administración de la allowlist persistida usa:

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/admin/runtime-admins` | Lista los IDs administradores y metadatos de alta. |
| `POST` | `/admin/runtime-admins` | Agrega `{ "userId": "…" }` (debe coincidir exactamente con un ID devuelto por introspección). |
| `DELETE` | `/admin/runtime-admins/:userId` | Revoca un ID; devuelve 409 si es el último administrador. |

## Delegaciones

Disponibles solo si `DELEGATION_PAYLOAD_ENCRYPTION_KEY` está configurada.

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/v1/delegations` | Lista delegaciones del usuario. |
| `GET` | `/v1/delegations/:id` | Consulta estado. |
| `GET` | `/v1/delegations/:id/events` | SSE recuperable; acepta `Last-Event-ID` o `?after=<cursor>`. |

Los estados son `queued`, `running`, `completed`, `failed` e `interrupted`. Ver [README](../README.md#delegaciones-entre-conversaciones) para semántica y límites de reintento.

## Imágenes generadas

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/v1/images` | `?limit=1..24&cursor=...`: página `{ items, hasMore, nextCursor }` de las imágenes que generó el agente en las conversaciones propias. |

Cada ítem es `{ id, conversationId, prompt, mimeType, dataUrl, createdAt }`, derivado de los `tool-result` de `image_generate` (incluye el base64 en `dataUrl`). Si se elimina la conversación o se edita el mensaje que la generó, la imagen deja de aparecer.

Errores JSON: `{ "error": "…" }`. Según la ruta, se usan estados HTTP 400, 401, 403, 404, 409, 413, 429, 500, 502 o 503.

[← Flujos](./03-flujos.md) · [Índice](./00-indice.md)
