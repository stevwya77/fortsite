import { createExtractor, type QuestionExtractor } from "../extract";
import { createTutor, type Tutor } from "../tutor";
import { claudeAsk } from "./claude";
import { geminiAsk } from "./gemini";
import type { Ask, AskOptions } from "./provider";

/**
 * Decides which AI does a student's work. Routes ask `resolveAi(userId)` each
 * time they need the AI instead of holding one for the whole server, so
 * different students can be on different providers. Today everyone gets the
 * server's own AI; a student's own connection would be looked up here.
 */

/** One way to reach an AI: the provider and the key to use with it. */
export type AiConnection = { provider: "claude" | "gemini"; apiKey: string };

/** The AI one student's requests use. Each part is null when no AI is available to them. */
export type StudentAi = {
  /** Splits exams into questions, and reads syllabi and rubrics. */
  extractor: QuestionExtractor | null;
  /** Checks practice work and gives hints. */
  tutor: Tutor | null;
};

/** Finds a student's AI by their user ID. May read the database, so call it outside transactions. */
export type ResolveAi = (userId: string) => Promise<StudentAi>;

const PROVIDERS: Record<AiConnection["provider"], (apiKey: string, options: AskOptions) => Ask> = {
  claude: claudeAsk,
  gemini: geminiAsk,
};

/** The extractor and tutor on one connection, or neither when there is none. */
export function aiOn(connection: AiConnection | null): StudentAi {
  if (!connection) return { extractor: null, tutor: null };
  const connect = (options: AskOptions) => PROVIDERS[connection.provider](connection.apiKey, options);
  return { extractor: createExtractor(connect), tutor: createTutor(connect) };
}

/**
 * The server's own connection, from whichever key is set, or null when neither
 * is. Claude wins when both are, since Anthropic doesn't train on API content;
 * Gemini's free tier is the no-cost option.
 */
export function serverConnection(keys: { anthropic?: string; gemini?: string }): AiConnection | null {
  const anthropic = keys.anthropic?.trim();
  const gemini = keys.gemini?.trim();
  if (anthropic) return { provider: "claude", apiKey: anthropic };
  if (gemini) return { provider: "gemini", apiKey: gemini };
  return null;
}

/** Gives every student the same AI. */
export function sameAiForAll(ai: StudentAi): ResolveAi {
  return async () => ai;
}
