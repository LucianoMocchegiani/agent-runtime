import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';

/** Modelo contra la API de OpenAI directa (ej. `gpt-4.1-mini`). */
export function openaiChatModel(apiKey: string, model: string, baseUrl?: string): LanguageModel {
  const openai = createOpenAI({ apiKey, ...(baseUrl ? { baseURL: baseUrl } : {}) });
  return openai(model);
}

/** Modelo contra endpoints compatibles con Chat Completions (DeepSeek no expone la Responses API). */
export function chatCompletionsModel(apiKey: string, model: string, baseUrl?: string): LanguageModel {
  const openai = createOpenAI({ apiKey, ...(baseUrl ? { baseURL: baseUrl } : {}) });
  return openai.chat(model);
}
