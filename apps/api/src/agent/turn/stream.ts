import { streamText, type ModelMessage, type Tool } from 'ai';
import { HTTPException } from 'hono/http-exception';
import { saveMessage } from '../../messages/persistence.js';
import type { ResolvedModel } from '../../llm/provider.js';
import { isAbortError, identifiedFacingLlmError } from '../../llm/errors.js';
import type { McpRegistry } from '../../mcp/registry.js';
import type { RuntimeSettings } from '../../runtime-config/service.js';
import { formatLlmRequestTrace } from './llm-trace.js';
import { persistAgentTurn, type AgentTurnStep } from './persistence.js';
import { recordAgentUsage } from '../../usage/persistence.js';
import { normalizeTokenCount } from '../../usage/validation.js';
import { randomUUID } from 'node:crypto';

/** Ejecuta el stream del modelo y coordina persistencia y cierre de recursos del turno. */
export async function streamPreparedAgentTurn(params: {
  conversationId: string;
  userId: string;
  model: ResolvedModel;
  registry: Pick<McpRegistry, 'close'>;
  runtimeSettings: Pick<RuntimeSettings, 'maxToolSteps' | 'llmTraceRequests'>;
  tools: Record<string, Tool>;
  userOnlyToolNames: ReadonlySet<string>;
  abortSignal?: AbortSignal;
  turnId?: string;
  outputTokenLimits: { maxOutputTokens: number };
  systemPrompt: string;
  messages: ModelMessage[];
}): Promise<Response> {
  const {
    conversationId,
    userId,
    model,
    registry,
    runtimeSettings,
    tools,
    userOnlyToolNames,
    abortSignal,
    turnId,
    outputTokenLimits,
    systemPrompt,
    messages,
  } = params;
  let closed = false;
  const closeAll = async () => {
    if (closed) {
      return;
    }
    closed = true;
    await registry.close().catch(() => undefined);
  };

  const startedAt = Date.now();
  const logTurn = (outcome: 'ok' | 'aborted' | 'error', fields: Record<string, unknown> = {}) => {
    const parts = {
      conv: conversationId,
      turnId,
      model: model.id,
      outcome,
      ms: Date.now() - startedAt,
      ...fields,
    };
    console.log(
      `turn ${Object.entries(parts)
        .filter(([, value]) => value !== undefined && value !== null)
        .map(([key, value]) => `${key}=${value}`)
        .join(' ')}`,
    );
  };

  let saved = false;
  let usageSaved = false;
  const usageTurnId = turnId ?? randomUUID();
  const recordUsage = async (
    outcome: 'ok' | 'aborted' | 'error',
    inputTokens?: unknown,
    outputTokens?: unknown,
  ) => {
    if (usageSaved) return;
    usageSaved = true;
    try {
      await recordAgentUsage({
        turnId: usageTurnId,
        userId,
        model: model.id,
        outcome,
        inputTokens: normalizeTokenCount(inputTokens),
        outputTokens: normalizeTokenCount(outputTokens),
        durationMs: Date.now() - startedAt,
        occurredAt: new Date(startedAt),
      });
    } catch (error) {
      console.error('[agent-usage-persist-failed]', error instanceof Error ? error.name : 'unknown');
    }
  };
  const acc: AgentTurnStep[] = [];
  let turnText = '';
  const saveOnce = async (text: string | undefined, steps: unknown, partialText?: string) => {
    if (saved) {
      await closeAll();
      return;
    }
    saved = true;
    const loose = Array.isArray(steps) ? (steps as AgentTurnStep[]) : acc;
    try {
      await persistAgentTurn(saveMessage, conversationId, userId, text, loose, userOnlyToolNames, partialText);
    } catch (error) {
      console.error(error);
    }
    await closeAll();
  };

  try {
    const result = streamText({
      model: model.languageModel,
      maxOutputTokens: outputTokenLimits.maxOutputTokens,
      system: systemPrompt,
      messages,
      tools,
      abortSignal,
      stopWhen: ({ steps }) => steps.length >= runtimeSettings.maxToolSteps,
      experimental_onStepStart: (event) => {
        if (!runtimeSettings.llmTraceRequests) {
          return;
        }
        try {
          console.info(formatLlmRequestTrace({
            conversationId,
            step: event.stepNumber + 1,
            model: model.id,
            maxOutputTokens: outputTokenLimits.maxOutputTokens,
            system: event.system,
            messages: event.messages,
            tools: event.tools,
            activeTools: event.activeTools,
          }));
        } catch {
          // No hacer fallar una llamada al proveedor por un problema al serializar el trace.
          console.warn('[llm-request] no se pudo serializar el payload de depuración');
        }
      },
      onChunk: ({ chunk }) => {
        if (chunk.type === 'text-delta') turnText += chunk.text;
      },
      onStepFinish: (step) => {
        acc.push(step as AgentTurnStep);
      },
      onFinish: async ({ text, steps, totalUsage, response }) => {
        logTurn('ok', {
          servedBy: response.modelId,
          steps: steps.length,
          in: totalUsage.inputTokens,
          out: totalUsage.outputTokens,
        });
        await recordUsage('ok', totalUsage.inputTokens, totalUsage.outputTokens);
        await saveOnce(text, steps);
      },
      onAbort: async ({ steps }) => {
        logTurn('aborted', { steps: steps.length, partialChars: turnText.length });
        await recordUsage('aborted');
        const fromEvent = Array.isArray(steps) ? (steps as AgentTurnStep[]) : [];
        const completed = fromEvent.length > 0 ? fromEvent : acc;
        const partialText = turnText || completed.map((step) => step.text ?? '').filter(Boolean).join('\n');
        await saveOnce(undefined, completed, partialText);
      },
      onError: async (event) => {
        if (isAbortError(event)) {
          logTurn('aborted');
          await recordUsage('aborted');
        } else {
          logTurn('error', { steps: acc.length, partialChars: turnText.length });
          await recordUsage('error');
          const details = typeof event === 'object' && event !== null
            ? event as { name?: unknown; code?: unknown; statusCode?: unknown; cause?: unknown }
            : {};
          const cause = typeof details.cause === 'object' && details.cause !== null
            ? details.cause as { code?: unknown; cause?: unknown }
            : {};
          const rootCause = typeof cause.cause === 'object' && cause.cause !== null
            ? cause.cause as { code?: unknown }
            : {};
          console.error('[turn-stream-error]', JSON.stringify({
            conversationId,
            turnId,
            errorName: typeof details.name === 'string' ? details.name : undefined,
            errorCode: typeof details.code === 'string' ? details.code : undefined,
            statusCode: typeof details.statusCode === 'number' ? details.statusCode : undefined,
            causeCode: typeof cause.code === 'string' ? cause.code : undefined,
            rootCauseCode: typeof rootCause.code === 'string' ? rootCause.code : undefined,
          }));
        }
        const partialText = turnText || acc.map((step) => step.text ?? '').filter(Boolean).join('\n');
        await saveOnce(undefined, acc, partialText);
      },
    });

    return result.toUIMessageStreamResponse({
      onError: (error) =>
        identifiedFacingLlmError(error, model.providerLabel) ||
        'El proveedor de IA no está disponible. Reintentá en un momento.',
    });
  } catch (error) {
    await recordUsage(isAbortError(error) ? 'aborted' : 'error');
    await closeAll();
    if (isAbortError(error)) {
      throw error;
    }
    console.error(error);
    throw new HTTPException(502, { message: identifiedFacingLlmError(error, model.providerLabel) });
  }
}
