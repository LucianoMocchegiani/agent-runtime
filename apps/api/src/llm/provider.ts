import type { LanguageModel } from 'ai';
import { AI_PROVIDERS, config, splitModelId, type AiProvider } from '../config.js';
import { chatCompletionsModel, openaiChatModel } from './openai.js';
import { openrouterChatModel } from './openrouter.js';

const factories: Record<AiProvider, (apiKey: string, model: string, baseUrl?: string) => LanguageModel> = {
  openrouter: openrouterChatModel,
  openai: openaiChatModel,
  deepseek: chatCompletionsModel,
  nan: chatCompletionsModel,
};

const providerLabels: Record<AiProvider, string> = {
  openrouter: 'OpenRouter',
  openai: 'OpenAI',
  deepseek: 'DeepSeek',
  nan: 'NaN',
};

/** Metadatos públicos de un modelo habilitado en el runtime. */
export type ModelInfo = {
  /** `proveedor/modelo`, el valor que manda el cliente. */
  id: string;
  provider: AiProvider;
  providerLabel: string;
  model: string;
};

/** Modelo habilitado junto con su instancia del proveedor y ventana de contexto efectiva. */
export type ResolvedModel = ModelInfo & {
  languageModel: LanguageModel;
  /** Presupuesto total de contexto aplicado al modelo por la configuración del perfil. */
  contextWindowTokens: number;
  /** Opciones del proveedor derivadas del perfil (por ahora, solo nivel de razonamiento). */
  providerOptions?: ReasoningProviderOptions;
};

/** Únicas formas de opciones que el runtime genera: Chat Completions usa `reasoning_effort`; OpenRouter, `reasoning.effort`. */
export type ReasoningProviderOptions =
  | { openai: { reasoningEffort: string } }
  | { openrouter: { reasoning: { effort: string } } };

const cache = new Map<string, LanguageModel>();

/** Traduce el nivel de razonamiento configurado al formato de cada proveedor. */
function reasoningProviderOptions(provider: AiProvider, effort: string | undefined): ReasoningProviderOptions | undefined {
  if (!effort) return undefined;
  return provider === 'openrouter'
    ? { openrouter: { reasoning: { effort } } }
    : { openai: { reasoningEffort: effort } };
}

/** Lista los modelos configurados en proveedores que tienen una clave real, en orden de `AI_PROVIDERS`. */
export function listModels(): ModelInfo[] {
  return AI_PROVIDERS.flatMap((provider) =>
    (config.ai.providers[provider]?.models.chat ?? []).map((model) => ({
      id: `${provider}/${model}`,
      provider,
      providerLabel: providerLabels[provider],
      model,
    })),
  );
}

/**
 * Resuelve exclusivamente el modelo elegido por el perfil de agente.
 * @param id Identificador completo `proveedor/modelo`.
 * @param fallbackContextWindow Ventana alternativa para modelos sin valor específico.
 * @param reasoningEffort Nivel de razonamiento del perfil; si se omite se usa el default del proveedor.
 * @returns Modelo listo para usar o `null` si no está configurado/habilitado.
 */
export function resolveModel(id: string | null | undefined, fallbackContextWindow: number, reasoningEffort?: string): ResolvedModel | null {
  const fullId = id?.trim() ?? '';
  const split = splitModelId(fullId);
  if (!split) {
    return null;
  }
  const provider = split.provider as AiProvider;
  const providerConfig = config.ai.providers[provider];
  if (!providerConfig || !providerConfig.models.chat.includes(split.model)) {
    return null;
  }
  // Provider instances capture credentials and endpoint; include both in the cache key so hot
  // rotations or endpoint changes cannot keep using a stale model instance. Neither is logged.
  const cacheKey = `${fullId}\u0000${providerConfig.apiKey}\u0000${providerConfig.baseUrl ?? ''}`;
  for (const key of cache.keys()) {
    if (key.startsWith(`${fullId}\u0000`) && key !== cacheKey) cache.delete(key);
  }
  let languageModel = cache.get(cacheKey);
  if (!languageModel) {
    languageModel = factories[provider](providerConfig.apiKey, split.model, providerConfig.baseUrl);
    cache.set(cacheKey, languageModel);
  }
  return {
    id: fullId,
    provider,
    providerLabel: providerLabels[provider],
    model: split.model,
    languageModel,
    contextWindowTokens: fallbackContextWindow,
    providerOptions: reasoningProviderOptions(provider, reasoningEffort),
  };
}
