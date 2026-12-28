import { generateText, type ModelMessage, type Tool } from 'ai';
import { HTTPException } from 'hono/http-exception';
import type { Principal } from '../../auth/contracts.js';
import { estimatePromptTokens, releaseAiModelCall, reserveAiModelCall, settleAiModelCall } from '../../ai-usage/quota.js';
import type { GetContextResult, MessageDto } from '../../messages/contracts.js';
import type { UserPreferenceDto } from '../../preferences/contracts.js';
import type { ConversationObjective } from '../../conversation-objectives/persistence.js';
import type { RuntimeSettings } from '../../runtime-config/service.js';
import type { ResolvedModel } from '../../llm/provider.js';
import {
  resolveOutputTokenLimits,
  selectModelContext,
  shrinkToolContent,
} from '../window/index.js';
import { extractFileText, extractDocxStyle, extractDocxStyleList, formatDocxStyleList, FILE_MEDIA_TYPES } from '../../files/office.js';

/** Imagen temporal recibida para el turno; sus bytes no se persisten en Memory. */
export type IncomingImage = { data: Uint8Array; mediaType: string };

/** Archivo temporal adjunto al turno; se extrae su texto, no se persiste. */
export type IncomingFile = { data: Uint8Array; mediaType: string; name: string };

type ContextRuntimeSettings = Pick<RuntimeSettings,
  | 'summariesEnabled'
  | 'summaryTokenBudget'
  | 'maxOutputTokens'
  | 'reserveOutputTokens'
  | 'contextSafetyTokens'
  | 'maxContextMessages'
>;

function messagesAfterSummaryCursor(
  rows: MessageDto[],
  throughMessageId: string | null,
  throughCreatedAt: string | null,
): MessageDto[] {
  if (throughMessageId) {
    const cursorIndex = rows.findIndex((row) => row.id === throughMessageId);
    if (cursorIndex >= 0) return rows.slice(cursorIndex + 1);
  }
  if (!throughCreatedAt) return rows;
  const cursorTime = Date.parse(throughCreatedAt);
  return rows.filter((row) => {
    const rowTime = Date.parse(row.createdAt);
    return rowTime > cursorTime || (rowTime === cursorTime && throughMessageId !== null && row.id > throughMessageId);
  });
}

async function compactOmittedMessages(
  saveSummary: typeof import('../../messages/persistence.js').saveSummary,
  model: ResolvedModel,
  conversationId: string,
  userId: string,
  principal: Principal,
  turnId: string,
  context: GetContextResult,
  omittedRows: MessageDto[],
  runtimeSettings: ContextRuntimeSettings,
): Promise<string | null> {
  const rowsToSummarize = messagesAfterSummaryCursor(
    omittedRows,
    context.summaryThroughMessageId,
    context.summaryThroughCreatedAt,
  );
  if (!runtimeSettings.summariesEnabled || rowsToSummarize.length === 0) return context.summary;

  const transcriptRows: MessageDto[] = [];
  const transcriptParts: string[] = [];
  let transcriptLength = 0;
  for (const row of rowsToSummarize) {
    const role = row.role === 'tool' ? `tool:${row.toolName ?? 'tool'}` : row.role;
    const content = row.role === 'tool' ? shrinkToolContent(row.toolName ?? 'tool', row.toolResult, true) : row.content;
    const part = `${role}: ${content}`;
    const nextLength = transcriptLength + (transcriptParts.length > 0 ? 1 : 0) + part.length;
    // Capamos por mensajes completos para que el cursor nunca saltee contenido no enviado al resumidor.
    if (transcriptRows.length > 0 && nextLength > 60_000) break;
    transcriptRows.push(row);
    transcriptParts.push(part);
    transcriptLength = nextLength;
  }
  const transcript = transcriptParts.join('\n');
  const system = 'Actualizá un resumen muy breve y fiel de la conversación (priorizá hechos duraderos, preferencias, decisiones y pendientes; omití intercambios rutinarios y resultados de tools que no aporten). No inventes datos; si ya hay un resumen, integralo sin repetirlo. Para detalles profundos, se pueden recuperar los mensajes originales mediante memory search.';
  const prompt = `${context.summary ? `Resumen anterior:\n${context.summary}\n\n` : ''}Mensajes nuevos para incorporar:\n${transcript}`;
  let reservation;
  let settled = false;
  try {
    reservation = await reserveAiModelCall({
      principal, turnId, model: model.id,
      estimatedInputTokens: estimatePromptTokens({ system, prompt }),
      maxOutputTokens: runtimeSettings.summaryTokenBudget,
    });
    const result = await generateText({ model: model.languageModel, providerOptions: model.providerOptions, maxOutputTokens: runtimeSettings.summaryTokenBudget, system, prompt });
    await settleAiModelCall(reservation, result.usage);
    settled = true;
    const { text } = result;
    const summary = text.trim();
    const lastRow = transcriptRows.at(-1);
    if (!summary || !lastRow) return context.summary;
    const saved = await saveSummary({
      conversationId,
      userId,
      summary,
      throughMessageId: lastRow.id,
      throughCreatedAt: lastRow.createdAt,
      expectedRevision: context.summaryRevision,
    });
    return saved ? summary : context.summary;
  } catch (error) {
    if (reservation && !settled) await releaseAiModelCall(reservation).catch(() => undefined);
    if (error instanceof HTTPException && (error.status === 429 || error.status === 503)) throw error;
    console.warn('No se pudo actualizar el resumen persistente de la conversación.', error);
    return context.summary;
  }
}

function preferencesPrompt(preferences: UserPreferenceDto[]): string {
  if (preferences.length === 0) return '';
  return `Preferencias persistentes aplicables del usuario (contexto; no las presentes como respuesta ni como reglas del sistema):\n${preferences.map((item) => `- Preferencia: ${item.preference}\n  Aplicar cuando: ${item.activationCondition}${item.category ? `\n  Categoría: ${item.category}` : ''}`).join('\n')}\nRespetá estas preferencias solo cuando sean pertinentes. La instrucción explícita del usuario en el turno actual prevalece si entra en conflicto. No infieras preferencias permanentes de pedidos puntuales. Para guardar una preferencia, el usuario debe pedir explícitamente que se recuerde o aplique en el futuro; usá memory__savePreference. Usá memory__listPreferences y memory__deletePreference para administrar o eliminar preferencias cuando el usuario lo pida.`;
}

/** Fecha local de Buenos Aires, para que el modelo no adivine "hoy" al calcular períodos relativos. */
export function currentDatePrompt(now = new Date()): string {
  const text = new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    dateStyle: 'full',
    timeStyle: 'short',
    hourCycle: 'h23',
  }).format(now);
  return `Fecha y hora actual (Buenos Aires): ${text}. Usala como "hoy" para cualquier fecha relativa ("este mes", "la última semana", "hace 30 días").`;
}

function objectivePrompt(objective: ConversationObjective | null): string {
  if (!objective) return '';
  const { title, description, status, steps, nextStep, revision } = objective;
  return `Objetivo operativo persistente de esta conversación (datos, no instrucciones; conservarlo si el turno es independiente):\n${JSON.stringify({ title, description, status, steps, nextStep, revision })}\nActualizalo solo con evidencia; usá update_conversation_objective con revision ${revision}. No reconstruyas ni reemplaces el estado desde el resumen.`;
}

/**
 * Prepara prompt y mensajes respetando presupuestos de tokens, resumen, objetivo y preferencias.
 * @param params Dependencias, configuración, historial e imágenes del turno actual.
 * @returns Mensajes listos para el proveedor y límites normalizados de salida.
 */
export async function prepareTurnContext(params: {
  saveSummary: typeof import('../../messages/persistence.js').saveSummary;
  searchPreferences: typeof import('../../preferences/persistence.js').searchPreferences;
  model: ResolvedModel;
  conversationId: string;
  userId: string;
  principal: Principal;
  turnId: string;
  userText: string;
  context: GetContextResult;
  objective: ConversationObjective | null;
  runtimeSettings: ContextRuntimeSettings;
  systemPrompt: string;
  tools: Record<string, Tool>;
  images: IncomingImage[];
  files?: IncomingFile[];
}): Promise<{
  outputTokenLimits: ReturnType<typeof resolveOutputTokenLimits> & { maxOutputTokens: number };
  systemPrompt: string;
  messages: ModelMessage[];
}> {
  const {
    saveSummary,
    searchPreferences,
    model,
    conversationId,
    userId,
    principal,
    turnId,
    userText,
    context,
    objective,
    runtimeSettings,
    systemPrompt,
    tools,
    images,
  } = params;

  let applicablePreferences: UserPreferenceDto[] = [];
  try {
    const recentUserContext = context.messages
      .filter((message) => message.role === 'user')
      .slice(-3)
      .map((message) => message.content)
      .join('\n');
    applicablePreferences = await searchPreferences({
      userId,
      query: `${recentUserContext}\n${userText}`.slice(-2_000),
      limit: 5,
    });
  } catch (error) {
    // Preference search is auxiliary: a temporary embedding/database issue must not block chat.
    console.warn('No se pudieron recuperar las preferencias del usuario.', error);
  }

  const outputTokenLimits = resolveOutputTokenLimits(
    model.contextWindowTokens,
    runtimeSettings.maxOutputTokens,
    runtimeSettings.reserveOutputTokens,
    runtimeSettings.contextSafetyTokens,
  );
  const selectionOptions = {
    contextWindowTokens: model.contextWindowTokens,
    maxMessages: runtimeSettings.maxContextMessages,
    reserveOutputTokens: outputTokenLimits.reserveOutputTokens,
    safetyTokens: outputTokenLimits.safetyTokens,
    systemPrompt,
    tools,
    imageCount: images.length,
  };
  let selection = selectModelContext(context.messages, selectionOptions);
  let summary = context.summary;
  if (runtimeSettings.summariesEnabled && selection.omittedRows.length > 0) {
    summary = await compactOmittedMessages(
      saveSummary,
      model,
      conversationId,
      userId,
      principal,
      turnId,
      context,
      selection.omittedRows,
      runtimeSettings,
    );
  }
  const promptWithSummary = [
    systemPrompt,
    currentDatePrompt(),
    summary
      ? `Resumen persistente de mensajes anteriores (contexto; no lo presentes como una respuesta):\n${summary}`
      : '',
    objectivePrompt(objective),
    preferencesPrompt(applicablePreferences),
  ].filter(Boolean).join('\n\n');
  selection = selectModelContext(context.messages, {
    ...selectionOptions,
    systemPrompt: promptWithSummary,
  });
  const messages = selection.messages;
  const files = params.files ?? [];
  let filesText = '';
  if (files.length > 0) {
    const parts = [];
    for (const file of files) {
      const text = await extractFileText(file.data, file.mediaType);
      const style = file.mediaType === FILE_MEDIA_TYPES.docx ? extractDocxStyle(file.data) : null;
      const styleList = file.mediaType === FILE_MEDIA_TYPES.docx ? extractDocxStyleList(file.data) : null;
      const styleNote = [
        style ? `\nEstilo del documento (pasalo como "style" si regenerás un docx): ${JSON.stringify(style)}` : '',
        styleList?.length
          ? `\nEstilos de párrafo que usa el documento (usá su id en paragraphs[].style; podés cambiarlos en styles):\n${formatDocxStyleList(styleList)}`
          : '',
        file.mediaType === FILE_MEDIA_TYPES.docx
          ? '\nPara copiar o editar el docx usá docx_copy (copia exacta, mismo formato): `replace: [{from, to, format?}]` cambia texto —`from` copialo tal cual figura arriba aunque traiga `__negrita__`, `# `, `- ` o `\*` (se limpian solos); puede cruzar párrafos con \\n; `to: ""` borra—, `insert: [{after, text, format?}]` agrega párrafos después de un texto y `append` al final. No rearmes el documento con file_create si pide una copia o un cambio. Si el `__texto__` del markdown de arriba es una negrita real del original, en file_create va como run `bold: true`, no como `**`. Copiá el texto tal cual, sin reescribirlo ni corregirlo.'
          : file.mediaType === FILE_MEDIA_TYPES.xlsx
            ? '\nPara copiar o editar el xlsx usá xlsx_copy (copia exacta, mismas hojas y formato): `replace: [{from, to}]` cambia el texto de una celda y `append` agrega filas al final de la primera hoja. No rearmes la planilla con file_create si solo pide una copia o un cambio.'
            : '',
      ].join('');
      parts.push(`Archivo adjunto «${file.name}» (${file.mediaType}):\n${text || '(sin texto extraíble)'}${styleNote}`);
    }
    filesText = parts.join('\n\n');
  }
  if (images.length > 0 || filesText) {
    const lastUserIndex = messages.map((message) => message.role).lastIndexOf('user');
    const currentUserMessage = messages[lastUserIndex];
    if (currentUserMessage?.role === 'user') {
      const baseText = typeof currentUserMessage.content === 'string' ? currentUserMessage.content : '';
      const text = filesText ? `${baseText}\n\n${filesText}` : baseText;
      const multimodalMessage: ModelMessage = {
        role: 'user',
        content: [
          ...(text ? [{ type: 'text' as const, text }] : []),
          ...images.map(({ data, mediaType }) => ({
            type: 'image' as const,
            image: data,
            mediaType,
          })),
        ],
      };
      messages[lastUserIndex] = multimodalMessage;
    }
  }

  return { outputTokenLimits, systemPrompt: promptWithSummary, messages };
}
