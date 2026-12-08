import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { AppConfig } from '../config/configuration';
import { SettingsService } from '../settings/settings.service';
import type { AiCompletionOptions, AiMessage } from './interfaces/ai-provider.interface';
import { AnthropicProvider } from './providers/anthropic.provider';
import { GeminiProvider } from './providers/gemini.provider';
import { OpenRouterProvider } from './providers/openrouter.provider';

/** Envia cada llamada al proveedor elegido con AI_PROVIDER. */
@Injectable()
export class AiGateway {
  private readonly config: AppConfig['ai'];
  constructor(
    config: ConfigService<AppConfig, true>,
    private readonly openrouter: OpenRouterProvider,
    private readonly anthropic: AnthropicProvider,
    private readonly gemini: GeminiProvider,
    // Opcional para los scripts que construyen el gateway sin Nest.
    @Optional() private readonly settings?: SettingsService,
  ) {
    this.config = config.get('ai', { infer: true });
  }
  isAvailable() {
    return this.config.enabled;
  }
  async complete(messages: AiMessage[], options: AiCompletionOptions = {}) {
    if (this.config.provider !== 'anthropic' && this.config.provider !== 'gemini')
      return this.openrouter.complete(messages, options);

    // Claude y Gemini razonan antes de responder y ese razonamiento cuenta en
    // el limite de tokens: los limites del panel fijan un esfuerzo por defecto
    // para las tareas cortas y un minimo de tokens para que la respuesta no se
    // corte. Solo se cobra lo que el modelo usa.
    const limits = await this.settings?.getAiLimits();
    const tuned: AiCompletionOptions = {
      ...options,
      effort: options.effort ?? limits?.quickEffort,
      maxTokens: Math.max(options.maxTokens ?? 0, limits?.minResponseTokens ?? 0) || undefined,
    };

    return this.config.provider === 'gemini'
      ? this.gemini.complete(messages, tuned)
      : this.anthropic.complete(messages, tuned);
  }
}
