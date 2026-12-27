import { createOpenAI } from '@ai-sdk/openai';
import { generateImage, jsonSchema, tool, type Tool } from 'ai';
import { config, splitModelId, type AiProvider } from '../../config.js';
import type { AgentToolContext } from './context.js';

/** Construye la herramienta de generación de imágenes, habilitada por perfil. */
export function buildImageTools({ imageGeneration, imageConfig }: AgentToolContext): Record<string, Tool> {
  if (!imageGeneration || !imageConfig) return {};
  const split = splitModelId(imageConfig.model);
  const providerConfig = split ? config.ai.providers[split.provider as AiProvider] : undefined;
  if (!split || !providerConfig) return {};
  return {
    image_generate: tool({
      description:
        'Genera una imagen a partir de un prompt de texto y la devuelve como bloque de imagen. Usala solo cuando el usuario pida explícitamente crear, dibujar o generar una imagen.',
      inputSchema: jsonSchema<{ prompt: string }>({
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'Descripción detallada de la imagen a generar.' },
        },
        required: ['prompt'],
        additionalProperties: false,
      }),
      execute: async ({ prompt }) => {
        const openai = createOpenAI({
          apiKey: providerConfig.apiKey,
          ...(providerConfig.baseUrl ? { baseURL: providerConfig.baseUrl } : {}),
        });
        const result = await generateImage({
          model: openai.image(split.model),
          prompt,
          providerOptions: { openai: { quality: 'low' } },
        });
        return {
          content: [{ type: 'image' as const, data: result.image.base64, mimeType: result.image.mediaType }],
        };
      },
      toModelOutput: ({ output }) => {
        const content = (output as { content: Array<{ type: string; data: string; mimeType: string }> }).content;
        return {
          type: 'content' as const,
          value: content.map((part) => ({
            type: 'image-data' as const,
            data: part.data,
            mediaType: part.mimeType,
          })),
        };
      },
    }),
  };
}
