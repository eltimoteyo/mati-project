import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { AppConfig } from '../../config/configuration';
import {
  AI_PROVIDERS,
  type AiCompletion,
  type AiCompletionOptions,
  type AiMessage,
  type AiProvider,
  type AiProviderName,
} from '../interfaces/ai-provider.interface';

/**
 * Tiempo maximo de una llamada. Con una senal del llamador (el turno del
 * agente), manda la del llamador y este tope solo evita una espera infinita.
 */
const CALL_TIMEOUT_MS = 60_000;
const CALL_TIMEOUT_WITH_SIGNAL_MS = 300_000;

/** Llamada a herramienta tal como la devuelve Gemini. */
interface GeminiToolCall {
  id: string;
  type?: string;
  function: { name: string; arguments: string };
  /** Firma del razonamiento: los modelos recientes exigen devolverla igual. */
  extra_content?: unknown;
}

interface GeminiResponse {
  choices?: Array<{
    message?: { content?: string | null; tool_calls?: GeminiToolCall[] };
    finish_reason?: string;
  }>;
  model?: string;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
}

/**
 * Google Gemini por su interfaz compatible con OpenAI.
 *
 * No se reutiliza el proveedor de OpenRouter: este envia parametros propios
 * de OpenRouter que Google rechaza, y las llamadas a herramientas de Gemini
 * llevan una firma que hay que devolver tal cual en el turno siguiente (si se
 * reconstruyen, los modelos recientes responden con un error 400).
 */
@Injectable()
export class GeminiProvider implements AiProvider {
  readonly name: AiProviderName = AI_PROVIDERS.GEMINI;
  private readonly config: AppConfig['ai'];

  constructor(config: ConfigService<AppConfig, true>) {
    this.config = config.get('ai', { infer: true });
  }

  isAvailable() {
    return this.config.enabled && this.config.provider === 'gemini';
  }

  async complete(messages: AiMessage[], options: AiCompletionOptions = {}): Promise<AiCompletion> {
    if (!this.isAvailable()) throw new ServiceUnavailableException('Gemini no está configurado');

    try {
      return await this.request(messages, options, true);
    } catch (error) {
      // No todos los modelos admiten fijar el razonamiento: si es lo que
      // rechazan, se repite sin el y el modelo usa el suyo por defecto.
      if (
        options.effort &&
        error instanceof ServiceUnavailableException &&
        /HTTP 400.*(reasoning|thinking)/i.test(error.message)
      )
        return this.request(messages, options, false);

      throw error;
    }
  }

  private async request(
    messages: AiMessage[],
    options: AiCompletionOptions,
    withEffort: boolean,
  ): Promise<AiCompletion> {
    const model = options.model ?? this.config.model;
    const response = await fetch(`${this.config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.apiKey ?? ''}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: messages.map((message) => this.toGemini(message)),
        max_tokens: options.maxTokens ?? 1400,
        ...(withEffort && options.effort ? { reasoning_effort: options.effort } : {}),
        ...(options.tools?.length
          ? {
              tools: options.tools.map((tool) => ({ type: 'function', function: tool })),
              tool_choice: options.toolChoice === 'none' ? 'none' : 'auto',
            }
          : {}),
      }),
      signal: options.signal
        ? AbortSignal.any([options.signal, AbortSignal.timeout(CALL_TIMEOUT_WITH_SIGNAL_MS)])
        : AbortSignal.timeout(CALL_TIMEOUT_MS),
    });

    if (!response.ok) {
      // El motivo de Google ("API key not valid", "model not found"...) es lo
      // que permite saber que arreglar; el codigo solo no basta.
      const detail = await response
        .json()
        .then((body: unknown) => {
          const first = (Array.isArray(body) ? body[0] : body) as
            | { error?: { message?: string } }
            | undefined;

          return first?.error?.message ?? '';
        })
        .catch(() => '');

      throw new ServiceUnavailableException(
        `Gemini no disponible (HTTP ${response.status}${detail ? `: ${detail.slice(0, 120)}` : ''})`,
      );
    }

    const payload = (await response.json()) as GeminiResponse;
    const choice = payload.choices?.[0];

    if (choice?.finish_reason === 'length')
      throw new ServiceUnavailableException('Respuesta de IA incompleta');

    const content = choice?.message?.content?.trim() ?? '';
    const rawCalls = choice?.message?.tool_calls ?? [];
    const toolCalls = rawCalls.map((call) => ({
      id: call.id,
      name: call.function.name,
      arguments: call.function.arguments || '{}',
    }));

    if (
      (!content && !toolCalls.length) ||
      (!toolCalls.length && options.validate && !options.validate(content))
    )
      throw new ServiceUnavailableException('Respuesta de IA inválida');

    return {
      content,
      toolCalls,
      // Se guardan las llamadas originales para devolverlas con su firma.
      providerContent: rawCalls,
      model: payload.model ?? model,
      provider: this.name,
      ...(payload.usage
        ? {
            usage: {
              promptTokens: payload.usage.prompt_tokens ?? 0,
              completionTokens: payload.usage.completion_tokens ?? 0,
              totalTokens: payload.usage.total_tokens ?? 0,
            },
          }
        : {}),
    };
  }

  /** Mensaje en el formato de chat compatible con OpenAI. */
  private toGemini(message: AiMessage): Record<string, unknown> {
    if (message.role === 'tool')
      return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };

    const content = message.image
      ? [
          { type: 'text', text: message.content },
          {
            type: 'image_url',
            image_url: { url: `data:${message.image.mimeType};base64,${message.image.data}` },
          },
        ]
      : message.content;

    if (message.role !== 'assistant' || !message.toolCalls?.length)
      return { role: message.role, content };

    const original = Array.isArray(message.providerContent)
      ? (message.providerContent as GeminiToolCall[])
      : [];

    return {
      role: 'assistant',
      content: message.content || null,
      tool_calls: message.toolCalls.map(
        (call) =>
          original.find((raw) => raw.id === call.id) ?? {
            id: call.id,
            type: 'function',
            function: { name: call.name, arguments: call.arguments },
          },
      ),
    };
  }
}
