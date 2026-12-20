# Perfiles de agente

Un perfil es una configuración reutilizable propiedad de Runtime: modelo, prompt, límites del agente y servidores MCP habilitados. Una conversación es el historial persistente que administra el módulo interno Memory. La conversación guarda `agentProfileId`; no guarda una copia de toda la configuración.

```text
Perfil (Runtime) ─────┐
                      ├── Conversación (Memory) ─── mensajes
Turno temporal ───────┘       usa el perfil asignado
```

La asociación es una referencia sin FK entre esquemas. Runtime valida el perfil al asignarlo y lo resuelve al comienzo de cada turno. No se reserva un proceso por hilo.

## Asignación y cambios

- Al crear una conversación, se puede elegir un perfil activo permitido para el scope del usuario. Si no se envía uno, Runtime usa el perfil predeterminado si está permitido; si no, el primer perfil permitido. Sin perfiles permitidos, responde `403`.
- `GET /v1/agent-profiles` devuelve únicamente perfiles que el solicitante puede seleccionar.
- `PATCH /v1/conversations/:id` acepta `agentProfileId` para cambiar la asignación y valida el permiso en el servidor. Enviar `null` restablece el perfil predeterminado accesible vigente.
- Los permisos se vuelven a comprobar al iniciar turnos de chat/voz, aprobar herramientas y ejecutar delegaciones; cambiar un perfil a un scope más restrictivo bloquea su uso en conversaciones existentes para quienes ya no están autorizados.
- Los scopes los determina Runtime a partir de la identidad validada: `admin` (administrador registrado de Runtime), `user-auth` (usuario autenticado) o `user-anon` (sesión anónima). El cliente no puede elegir ni declarar su scope.
- Los perfiles archivados no se ofrecen para nuevas asignaciones, pero se conservan para las conversaciones que ya los usan. Runtime puede resolverlos para esos hilos.
- Un cambio en la configuración del perfil se aplica a los próximos turnos. Un turno en curso conserva la instantánea con la que comenzó.

## Nivel de razonamiento

`model.reasoningEffort` es opcional y fija el esfuerzo de razonamiento de los modelos que lo admiten:

```json
{
  "model": {
    "chat": "nan/deepseek-v4-flash",
    "reasoningEffort": "low"
  }
}
```

Los valores válidos dependen del proveedor del `model.chat` elegido: OpenAI `none|minimal|low|medium|high|xhigh|max`; OpenRouter `none|minimal|low|medium|high|xhigh`; DeepSeek `none|low|high|max`; NaN `none|low|medium|high`. Si se omite, se usa el valor por defecto del modelo (en NaN, `high`). Runtime lo traduce al parámetro de cada API: `reasoning_effort` en Chat Completions y `reasoning.effort` en OpenRouter y la Responses API de OpenAI. Aplica al chat y al resumen de contexto del turno; no aplica a Realtime ni a embeddings.

## MCP por perfil

`config.mcpServers` es una lista opcional de nombres de servidores MCP definidos en la configuración global. Solo los servidores enumerados se conectan y sus herramientas se exponen en chat y voz; las rutas de aprobación también vuelven a validar contra ese conjunto. Usá `[]` para deshabilitar MCP en un perfil. Si se omite, se mantiene la compatibilidad con perfiles anteriores y se habilitan todos los MCP configurados.

```json
{
  "config": {
    "mcpServers": ["workspace", "jira"]
  }
}
```

## Scopes de acceso

`config.allowedScopes` permite limitar qué identidades pueden seleccionar y usar un perfil:

```json
{
  "config": {
    "allowedScopes": ["admin", "user-auth"]
  }
}
```

Los valores admitidos son `admin`, `user-auth` y `user-anon`. Una lista vacía bloquea el perfil para todos; si se omite la propiedad, se conserva el acceso anterior para los tres scopes. Por ejemplo, `{"allowedScopes":["admin"]}` lo reserva a administradores de Runtime.

## Configuración de voz por perfil

La voz no se habilita implícitamente. Aunque `model.realtime` puede estar configurado, la voz queda deshabilitada si `config.realtime` está ausente. Para deshabilitarla, eliminá la propiedad `realtime` de `config`.

Para habilitarla, configurá primero `ai.providers.openai.models.realtime` y `ai.providers.openai.realtime.voices` en Administración → Provider. Luego seleccioná `model.realtime` y agregá `config.realtime` al perfil. `config.systemPrompt` es compartido por chat y Realtime; los límites de chat están aislados en `config.chat`. En Realtime, `maxContextMessages` limita los mensajes anteriores incluidos (default 12) y `maxInstructionsCharacters` limita la longitud total de instrucciones enviadas al modelo (default 24000). `maxMessageCharacters`, `maxToolResultCharacters` y `maxSummaryCharacters` limitan por separado el contenido de mensajes, resultados de herramientas y resumen (defaults 4000, 2000 y 4000). `maxOutputTokens` limita la salida por respuesta (default 4096; el proveedor admite enteros entre 1 y 4096 e incluye llamadas a herramientas). El objeto `vad` ajusta el VAD server-side: threshold (0.5), prefixPaddingMs (300), silenceDurationMs (500), createResponse (true) e interruptResponse (true). Todos son configurables por perfil y reciben defaults si se omiten.

```json
{
  "name": "Predeterminado",
  "model": {
    "chat": "openai/gpt-4.1-mini",
    "realtime": "gpt-realtime"
  },
  "config": {
    "systemPrompt": "Sos un asistente útil y claro.",
    "chat": {
      "contextTokenBudget": 10000,
      "maxContextMessages": 20,
      "maxOutputTokens": 4096,
      "reserveOutputTokens": 4096,
      "contextSafetyTokens": 512,
      "maxToolSteps": 8,
      "llmTraceRequests": false,
      "summariesEnabled": true,
      "summaryTokenBudget": 300
    },
    "realtime": {
      "voice": "alloy",
      "maxContextMessages": 12,
      "maxInstructionsCharacters": 24000,
      "maxMessageCharacters": 4000,
      "maxToolResultCharacters": 2000,
      "maxSummaryCharacters": 4000,
      "maxOutputTokens": 4096,
      "vad": {
        "threshold": 0.5,
        "prefixPaddingMs": 300,
        "silenceDurationMs": 500,
        "createResponse": true,
        "interruptResponse": true
      }
    }
  }
}
```

Runtime valida `model.realtime` y `config.realtime.voice` contra los catálogos de Provider. `model` solo admite `chat` y `realtime`; `config.realtime` admite voz, límites de contexto/salida y ajustes VAD documentados arriba; `vad` controla solo los parámetros de `server_vad`, no el modo de detección ni modelos de audio. Los perfiles existentes se normalizan al leerlos: los ajustes de chat planos pasan a `config.chat`, `chatSystemPrompt` pasa a `systemPrompt` y los límites Realtime omitidos reciben los defaults indicados. La voz de conversación usa WebRTC con OpenAI Realtime: Runtime crea una credencial efímera, aplica las instrucciones e historial reciente del perfil asignado y envía al modelo las tools MCP/delegación autorizadas. Las llamadas de tools vuelven al backend autenticado y no exponen MCP al navegador. No se solicita ni se persiste transcripción; tampoco se almacena el audio de la sesión. El navegador se conecta al endpoint Realtime anunciado por Runtime y recibe audio directamente; las claves permanentes nunca salen del servidor.

La disponibilidad se resuelve para el perfil asignado a cada conversación. Al cambiar de perfil, la opción de voz se actualiza; las conversaciones con perfiles sin `config.realtime` no usan voz aunque el proveedor esté configurado. Quitar del catálogo una opción que utiliza un perfil la deja temporalmente no disponible hasta que el perfil se actualice o se vuelva a habilitar esa opción.

## Migración de hilos existentes

La migración agrega `agent_profile_id` a `public.conversations` sin FK entre el esquema público y `runtime`. Al iniciar Runtime, los hilos sin asignación se fijan al perfil activo más antiguo según `created_at` e `id`. Este backfill es idempotente: cambiar el perfil predeterminado más adelante no reasigna conversaciones existentes. El inicio falla si quedan hilos sin asignar (por ejemplo, si no hay un perfil activo), en vez de dejar datos ambiguos. La columna heredada `sort_order` permanece en la tabla por compatibilidad, pero ya no determina la selección de perfiles.

Si un hilo no tiene perfil asignado o su referencia ya no se puede resolver, Runtime no cambia silenciosamente de agente: rechaza el turno con un error para que la asignación se corrija.

## Administración

La administración de perfiles sigue bajo `/admin/agent-profiles`; el listado seleccionable para chats está en `GET /v1/agent-profiles`. El endpoint de modelos y las credenciales siguen siendo responsabilidad de Runtime.
