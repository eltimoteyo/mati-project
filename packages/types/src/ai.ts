import type { TicketPriority } from './ticket';

/* -----------------------------------------------------------------------------
 * Asistente de soporte
 * -------------------------------------------------------------------------- */

/**
 * Estado del asistente.
 *
 * La interfaz lo consulta antes de ofrecer nada: si no hay proveedor
 * configurado, no se muestran botones que fueran a fallar al pulsarlos.
 */
export interface AiStatus {
  provider?: string;
  agentModel?: string | null;
  enabled: boolean;
  /** Modelo activo. `null` cuando el asistente no esta configurado. */
  model: string | null;
}

/** Resultado de una llamada real de prueba al proveedor de IA. */
export interface AiConnectionTest {
  ok: boolean;
  provider: string | null;
  /** Modelo que respondio, o el configurado si fallo. */
  model: string | null;
  latencyMs: number;
  /** Motivo del fallo tal como lo da el proveedor. */
  error: string | null;
}

export const AI_REPLY_TONES = {
  NEUTRAL: 'NEUTRAL',
  EMPATHETIC: 'EMPATHETIC',
  TECHNICAL: 'TECHNICAL',
} as const;

export type AiReplyTone = (typeof AI_REPLY_TONES)[keyof typeof AI_REPLY_TONES];

export const AI_REPLY_TONE_LABELS: Record<AiReplyTone, string> = {
  NEUTRAL: 'Neutro y profesional',
  EMPATHETIC: 'Cercano y empatico',
  TECHNICAL: 'Tecnico y detallado',
};

export interface AiSuggestReplyInput {
  tone?: AiReplyTone;
  /** Indicaciones concretas para esta respuesta. */
  instructions?: string;
}

export interface AiSuggestion {
  /** Texto propuesto, listo para revisar antes de enviarlo. */
  content: string;
  model: string;
}

/** Clasificacion propuesta para un ticket. */
export interface AiClassification {
  /** Categoria sugerida de entre las existentes. `null` si ninguna encaja. */
  categoryId: string | null;
  categoryName: string | null;
  priority: TicketPriority;
  /** Por que se propone esa clasificacion, en una frase. */
  reasoning: string;
  model: string;
}

/**
 * Ticket propuesto a partir de un chat de WhatsApp.
 *
 * Es un borrador: se vuelca en el formulario para revisarlo, salvo que quien
 * atiende elija crearlo directamente.
 */
export interface AiTicketDraft {
  subject: string;
  description: string;
  priority: TicketPriority;
  /** Categoria sugerida de entre las existentes. `null` si ninguna encaja. */
  categoryId: string | null;
  categoryName: string | null;
  /** Por que se propone esa prioridad y categoria, en una frase. */
  reasoning: string;
  model: string;
}

export interface AiSummary {
  /** Resumen del caso en unas pocas frases. */
  summary: string;
  /** Proximos pasos sugeridos. */
  nextSteps: string[];
  model: string;
}
