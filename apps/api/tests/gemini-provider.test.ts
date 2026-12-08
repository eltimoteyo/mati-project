import type { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GeminiProvider } from '../src/ai/providers/gemini.provider';
import type { AppConfig } from '../src/config/configuration';
import { envSchema } from '../src/config/env.validation';

const config = {
  get: () => ({
    provider: 'gemini',
    apiKey: 'gemini-key',
    baseUrl: 'https://example.invalid/v1beta/openai',
    enabled: true,
    model: 'gemini-test',
    agentModel: 'gemini-test',
  }),
} as unknown as ConfigService<AppConfig, true>;

const ok = (message: Record<string, unknown>) =>
  new Response(
    JSON.stringify({
      model: 'gemini-test',
      choices: [{ message, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    }),
    { status: 200 },
  );

afterEach(() => vi.unstubAllGlobals());

describe('Proveedor Gemini', () => {
  it('envía la clave, el modelo, el razonamiento y las herramientas en formato compatible', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      ok({
        content: null,
        tool_calls: [
          {
            id: 'call-1',
            type: 'function',
            function: { name: 'buscar_conocimiento', arguments: '{"consulta":"web"}' },
            extra_content: { google: { thought_signature: 'firma' } },
          },
        ],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await new GeminiProvider(config).complete(
      [
        { role: 'system', content: 'Eres soporte' },
        { role: 'user', content: 'Se cayó mi web' },
      ],
      {
        tools: [{ name: 'buscar_conocimiento', description: 'Guías', parameters: { type: 'object' } }],
        effort: 'medium',
        maxTokens: 4000,
      },
    );

    const [url, init] = fetchMock.mock.calls[0]!;
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(url).toBe('https://example.invalid/v1beta/openai/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer gemini-key');
    expect(body).toMatchObject({
      model: 'gemini-test',
      reasoning_effort: 'medium',
      max_tokens: 4000,
      tool_choice: 'auto',
    });
    expect(result.toolCalls).toEqual([
      { id: 'call-1', name: 'buscar_conocimiento', arguments: '{"consulta":"web"}' },
    ]);
    expect(result.usage?.totalTokens).toBe(15);
  });

  it('devuelve la llamada a herramienta con su firma original en el turno siguiente', async () => {
    const original = {
      id: 'call-1',
      type: 'function',
      function: { name: 'buscar_conocimiento', arguments: '{}' },
      extra_content: { google: { thought_signature: 'firma' } },
    };
    const fetchMock = vi.fn().mockResolvedValue(ok({ content: '{"action":"reply"}' }));
    vi.stubGlobal('fetch', fetchMock);

    await new GeminiProvider(config).complete([
      { role: 'user', content: 'Hola' },
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'call-1', name: 'buscar_conocimiento', arguments: '{}' }],
        providerContent: [original],
      },
      { role: 'tool', toolCallId: 'call-1', content: '{"guias":[]}' },
    ]);

    const body = JSON.parse(fetchMock.mock.calls[0]![1].body as string) as {
      messages: Array<Record<string, unknown>>;
    };
    expect(body.messages[1]!.tool_calls).toEqual([original]);
    expect(body.messages[2]).toEqual({ role: 'tool', tool_call_id: 'call-1', content: '{"guias":[]}' });
  });

  it('el error incluye el motivo que da Google', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify([{ error: { code: 400, message: 'API key not valid.' } }]),
          { status: 400 },
        ),
      ),
    );

    await expect(
      new GeminiProvider(config).complete([{ role: 'user', content: 'Hola' }]),
    ).rejects.toThrow('Gemini no disponible (HTTP 400: API key not valid.)');
  });

  it('si el modelo no admite fijar el razonamiento, repite sin él', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: { message: 'reasoning_effort is not supported' } }),
          { status: 400 },
        ),
      )
      .mockResolvedValueOnce(ok({ content: 'ok' }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await new GeminiProvider(config).complete([{ role: 'user', content: 'Hola' }], {
      effort: 'low',
    });

    expect(result.content).toBe('ok');
    const retry = JSON.parse(fetchMock.mock.calls[1]![1].body as string) as Record<string, unknown>;
    expect(retry.reasoning_effort).toBeUndefined();
  });

  it('se elige con AI_PROVIDER=gemini y tiene un modelo por defecto', () => {
    const env = envSchema.parse({
      DATABASE_URL: 'postgresql://localhost/test',
      JWT_SECRET: 'x'.repeat(40),
      JWT_REFRESH_SECRET: 'y'.repeat(40),
      AI_PROVIDER: 'gemini',
      GEMINI_API_KEY: ' "clave" ',
    });

    expect(env.AI_PROVIDER).toBe('gemini');
    expect(env.GEMINI_API_KEY).toBe('clave');
    expect(env.GEMINI_MODEL).toBeTruthy();
  });
});
