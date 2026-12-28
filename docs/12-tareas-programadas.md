# Tareas programadas

Implementación futura. Este documento es la especificación; nada de esto está implementado todavía (ver "Estado").

## Objetivo

Que un usuario pueda programar una tarea que dispare un prompt de un perfil de agente en horarios definidos (ej. "cada 4 horas, lunes a viernes, todo el año") y que su resultado quede en una conversación identificada como conversación de tarea.

## Decisiones cerradas

| Tema | Decisión |
|---|---|
| Disparador | Solo `cron` (horario/días/zona horaria). El enum queda extensible (`cron`, `webhook`, `event`) pero solo `cron` se implementa. |
| Eventos | Fuera. "Llega un mail → tarea que lee y contesta" queda como caso futuro; usaría el mismo contrato `evento → payload → run`. |
| Perfil | Uno asignado por tarea (`agent_profile_id`), igual que en una conversación. |
| Conversación | Una por tarea, con `kind = 'scheduled_task'` para mostrar el ícono. |
| Actor | El dueño (`user_id`), con `principal` y `profileScope` congelados al crear/editar la tarea. Sin token vivo: `accessToken = ''`. |
| Credenciales duras | MCP `oauth` (refresh persistido) y `headers` estáticos. MCP `auth` pass-through **fuera del MVP**. |
| Concurrencia | `allow` / `forbid` / `replace`, por defecto `forbid`. |
| Reintentos | `max_retries` con backoff; agotados → `dead` + aviso al dueño. |
| Misfire | Por defecto `skip`: al volver, ejecutar solo la ocurrencia más reciente. |
| Permisos | No hay RBAC en el repo: la tarea pertenece al `user_id` que la creó. La config global sigue en `RuntimeAdmin`. |

## Caso testigo

"cada 4 horas, lunes a viernes, todo el año"

- `cron_expression = '0 */4 * * 1-5'`
- `timezone = 'America/Argentina/Buenos_Aires'`
- `starts_at` / `ends_at` vacíos → indefinida y sin acotar
- `host` 16:42 → próxima ocurrencia hoy 20:00
- `occurrence_key = taskId + '2026-12-28T20:00:00-03:00'`
- Próximas 5 ocurrencias: 20:00, 00:00, 04:00, 08:00, 12:00 (siempre `minuto 0`, días lun–vie)

## Modelo de datos (`schema runtime`, SQL crudo)

Sigue la convención de `runtime.delegation_jobs`: migración SQL en `apps/api/prisma/migrations/`, acceso con `$queryRaw`. No va en `schema.prisma` (que es de Memory, `public`).

### `runtime.scheduled_tasks`

| Columna | Tipo | Notas |
|---|---|---|
| `id` | `uuid PK` | |
| `user_id` | `text NOT NULL` | dueño; el `user_id` de `principal` |
| `name` | `text NOT NULL` | nombre visible |
| `prompt` | `text NOT NULL` | texto que se le pasa a `streamAgentTurn` |
| `cron_expression` | `text NOT NULL` | 5 campos estándar |
| `timezone` | `text NOT NULL` | IANA |
| `starts_at` / `ends_at` | `timestamptz NULL` | opcionales |
| `conversation_id` | `uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE` | la conversación de la tarea |
| `profile_scope` | `text NOT NULL` | `resolveAgentProfileScope` congelado al crear/editar |
| `principal` | `jsonb NOT NULL` | snapshot de `Principal` (ver "Actor") |
| `enabled` | `boolean NOT NULL DEFAULT true` | |
| `concurrency_policy` | `text NOT NULL DEFAULT 'forbid'` | `allow`/`forbid`/`replace` |
| `max_retries` | `int NOT NULL DEFAULT 0` | 0–5 |
| `run_timeout_sec` | `int NOT NULL DEFAULT 300` | |
| `misfire_policy` | `text NOT NULL DEFAULT 'skip'` | `skip`/`catchup` |
| `next_run_at` | `timestamptz NULL` | desnormalizado; lo lee el scheduler |
| `created_at` / `updated_at` | `timestamptz` | |

Índices:
- `scheduled_tasks_due_idx ON (next_run_at) WHERE enabled`
- `scheduled_tasks_user_idx ON (user_id, created_at DESC)`

### `runtime.task_runs`

| Columna | Tipo | Notas |
|---|---|---|
| `id` | `uuid PK` | |
| `task_id` | `uuid NOT NULL REFERENCES runtime.scheduled_tasks(id) ON DELETE CASCADE` | |
| `conversation_id` | `uuid NOT NULL` | denormalizado para consultas de listado |
| `occurrence_key` | `text NOT NULL` | idempotencia |
| `scheduled_for` | `timestamptz NOT NULL` | ocurrencia que representa |
| `status` | `text NOT NULL` | `queued` / `running` / `succeeded` / `failed` / `skipped` / `dead` |
| `attempt` | `int NOT NULL DEFAULT 1` | |
| `claimed_by` | `text NULL` | worker |
| `lease_until` | `timestamptz NULL` | |
| `available_at` | `timestamptz NOT NULL DEFAULT clock_timestamp()` | backoff de reintento |
| `started_at` / `finished_at` | `timestamptz NULL` | |
| `error_code` | `text NULL` | legible/estable, no stack |
| `output_text` | `text NULL` | opcional; el texto ya queda en `messages` |
| `tokens_used` | `bigint NULL` | |
| `created_at` | `timestamptz NOT NULL DEFAULT clock_timestamp()` | |

Restricciones e índices:
- `UNIQUE (task_id, occurrence_key)` ← **idempotencia**
- `task_runs_claim_idx ON (available_at, created_at) WHERE status = 'queued'`
- `task_runs_expired_idx ON (lease_until) WHERE status = 'running'`
- `CHECK ((status = 'running') = (claimed_by IS NOT NULL AND lease_until IS NOT NULL))` (igual que delegaciones)

### Cambio en `public.conversations`

Nueva columna `kind text NOT NULL DEFAULT 'chat'` con `CHECK (kind IN ('chat','scheduled_task'))`. Migración Prisma. La UI usa `kind` para el ícono.

## Flujo

```text
[worker de tareas]  --(cada 60 s)-->  ¿next_run_at <= now()?
        │                                      │
        │  INSERT task_runs (queued)           │  UPDATE next_run_at = siguiente ocurrencia
        └──────────────────────────────────────┘
                        │
[worker de tareas]  --claim (SKIP LOCKED + lease)-->  streamAgentTurn(...)  --> consume()
                        │
                    finish: succeeded | failed (retry) | dead
```

1. **Scheduler** (mismo worker, timer propio): `SELECT ... FROM runtime.scheduled_tasks WHERE enabled AND next_run_at <= now() FOR UPDATE SKIP LOCKED`. Por cada tarea, inserta el `task_run` (si no existe por `occurrence_key`) y avanza `next_run_at`.
2. **Claim**: igual que `claimDelegation`, con `FOR UPDATE SKIP LOCKED`, lease y renovación por `setInterval` (mismos tiempos que delegaciones: 120 s lease, 30 s renew).
3. **Ejecución**: reusa `streamAgentTurn` con `accessToken: ''`, el `profile` del `conversation.agent_profile_id`, y `confirmUserOnlyTools: true` (sin `isDelegation`).
4. **Cierre**: `succeeded` si el stream termina sin error; `failed` + `attempt+1` y `available_at` con backoff si el error es reintentable; `dead` si se agotan los intentos.

## Actor y credenciales

- `principal` **congelado** en la fila al crear/editar: `{ userId, aiQuotaScopeId, aiQuotaTokenLimit, aiQuotaPeriod, email, name }`. Es el que se le pasa a `assertAiQuotaAvailable` y a `streamAgentTurn`.
- `profile_scope` congelado al crear/editar con `resolveAgentProfileScope(accessToken, userId)` (ahí sí hay token). El worker valida con `canSelectAgentProfile(profile, task.profile_scope)`.
- `accessToken: ''` en la ejecución (el runtime ya soporta el modo anónimo).
- MCP `oauth`: `getMcpOAuthAccessToken(userId, ...)` lee la conexión persistida. Si el refresh falla → el run queda `failed` con `error_code = 'mcp_oauth_reconnect'`.
- MCP `headers` estáticos: sin cambios.
- MCP `auth` pass-through: **no soportado** (Bearer vacío). El servidor debe ser `optional: true` o usar `oauth`/`headers`.
- `shortcut: la cuota y el scope son snapshot al crear/editar la tarea, refrescar si cambian en el proveedor`.

## Concurrencia y solapamiento

- `forbid` (default): si hay un run `running` de la misma tarea, la ocurrencia nueva se inserta como `skipped`.
- `allow`: se encola; el turno de la conversación serializa de todos modos (lease por conversación, `409` si está tomado) → el worker reintenta con `defer` como hace `deferDelegation`.
- `replace`: cancela el run `running` (aborta por `AbortSignal`, igual que el lease de turno) y encola el nuevo.

## Misfire

Al arrancar (o al encontrar `next_run_at` muy atrás), el scheduler:
- `skip` (default): crea un solo run con `scheduled_for = now()` y saltea las perdidas.
- `catchup`: crea un run por cada ocurrencia perdida (con tope, p. ej. 20, y si supera el tope → `skipped`).

`shortcut: skip por defecto no reconstruye el historial perdido; catchup tiene tope fijo`.

## Idempotencia y reintentos

- `occurrence_key = taskId + ISO(scheduled_for)` con la zona horaria de la tarea. `UNIQUE (task_id, occurrence_key)`.
- Reintento no cambia `occurrence_key`: reusa la misma fila con `attempt + 1`.
- Backoff: `min(2^attempt * 60 s, 1 h)`.
- Errores **no** reintentables (no incrementan `attempt`): `profile_forbidden`, `profile_unavailable`, `model_unavailable`, `mcp_oauth_reconnect`. Van directo a `failed` con `error_code` legible.
- Al pasar a `dead` → notificación al dueño (badge en la conversación de la tarea).
- Crash de worker: `interruptExpiredRuns` (igual que `interruptExpiredJobs`) marca `failed` con `error_code = 'worker_lost'`; el siguiente intento lo crea la siguiente ocurrencia. No se recrea el run perdido.
- Retención: job aparte (o al arrancar) que borra `task_runs` de más de 90 días.

## HTTP

Bajo `/v1` (auth `requirePrincipal`), módulo `apps/api/src/scheduled-tasks/`:

| Método y ruta | Uso |
|---|---|
| `POST /v1/scheduled-tasks` | crea tarea + conversación (`kind='scheduled_task'`) en una transacción |
| `GET /v1/scheduled-tasks` | lista propia |
| `GET /v1/scheduled-tasks/:id` | detalle |
| `PATCH /v1/scheduled-tasks/:id` | edita `name`, `prompt`, `cron_expression`, `timezone`, `enabled`, `concurrency_policy`, `max_retries`, `run_timeout_sec`, `profile_scope`/`principal` (se recalculan en cada edición) |
| `DELETE /v1/scheduled-tasks/:id` | borra tarea (cascade de runs y conversación) |
| `GET /v1/scheduled-tasks/:id/runs` | últimos runs (status, scheduled_for, started_at, error_code) |

Validación de `cron_expression` con `croner` (librería nueva, zero-dep): parsea + da `next()` con timezone. Es la única dependencia nueva; un parser de cron casero es peor.

## UI (mínimo)

- Lista de conversaciones: ícono de tarea cuando `conversation.kind === 'scheduled_task'`.
- Vista de tarea: nombre, cron legible, próxima ejecución, última ejecución con estado, habilitar/deshabilitar.
- Notificación: badge en la conversación cuando un run termina en `failed`/`dead`.
- Pantalla de creación: prompt, horario (días + hora + zona), perfil.

## Tests (mínimos a escribir)

- `cron.test.ts`: caso testigo → próximas 5 ocurrencias; cambio de año; DST.
- `persistence.test.ts` / integración: idempotencia por `occurrence_key` (doble insert no duplica), claim con `SKIP LOCKED` (dos workers → un run), `interruptExpiredRuns`.
- `worker.test.ts`: `concurrency_policy forbid` saltea; `max_retries` → `dead`.
- Igual patrón que `delegations/payload.test.ts` (unidad) y `conversation-objectives/persistence.integration.test.ts` (integración).

## Estado

- [x] Migración SQL (`runtime.scheduled_tasks`, `runtime.task_runs`) + migración Prisma (`conversations.kind`)
- [x] Módulo `apps/api/src/scheduled-tasks/` (constants, contracts, persistence, service, routes, worker)
- [x] Registro del worker en `apps/api/src/index.ts` (junto a `startDelegationWorker`)
- [x] Montaje de rutas en `apps/api/src/app.ts` (`/v1/scheduled-tasks`)
- [x] Cliente: `packages/client/src/scheduled-tasks.ts` + `Conversation.kind`
- [x] UI: ícono por `kind`, panel `ScheduledTasks`, acceso en la barra lateral
- [x] Tests: `contracts.test.ts` (cron) + `persistence.integration.test.ts` (idempotencia, claim, retry, aislamiento)
- [x] `croner` en `apps/api/package.json`

## Riesgos conocidos

- Cuota y scope congelados: si cambia la cuota del proveedor, la tarea usa el valor viejo hasta editar la tarea.
- MCP con `auth` pass-through no funciona en tareas programadas.
- La aprobación de herramientas `chat/userOnly` deja pendientes que nadie confirma solo; la tarea no continúa automáticamente después (ver `docs/pendings/aprobacion-herramientas-mcp.md`, punto 5).
- `croner` es la única dependencia nueva.
