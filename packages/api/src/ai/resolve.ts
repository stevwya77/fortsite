import { createExtractor, type QuestionExtractor } from "../extract";
import { createTutor, type Tutor } from "../tutor";
import { checkClaudeKey, claudeAsk } from "./claude";
import { checkGeminiKey, geminiAsk } from "./gemini";
import type { Ask, AskOptions, KeyCheck } from "./provider";

/**
 * Decides which AI does a student's work. Routes ask `resolveAi(userId)` each
 * time they need the AI instead of holding one for the whole server, so
 * different students can be on different providers: their own key if they
 * added one (student-keys.ts), else the server's.
 */

export type AiProvider = "claude" | "gemini";

/** One way to reach an AI: the provider and the key to use with it. */
export type AiConnection = { provider: AiProvider; apiKey: string };

/** The AI one student's requests use. Each part is null when no AI is available to them. */
export type StudentAi = {
  /** Splits exams into questions, and reads syllabi and rubrics. */
  extractor: QuestionExtractor | null;
  /** Checks practice work and gives hints. */
  tutor: Tutor | null;
};

/** Finds a student's AI by their user ID. May read the database, so call it outside transactions. */
export type ResolveAi = (userId: string) => Promise<StudentAi>;

type Provider = {
  ask: (apiKey: string, options: AskOptions) => Ask;
  check: (apiKey: string) => Promise<KeyCheck>;
};

const PROVIDERS: Record<AiProvider, Provider> = {
  claude: { ask: claudeAsk, check: checkClaudeKey },
  gemini: { ask: geminiAsk, check: checkGeminiKey },
};

/** One caller's calls on a connection. */
export const askOn = ({ provider, apiKey }: AiConnection, options: AskOptions) => PROVIDERS[provider].ask(apiKey, options);

/** Asks a connection's provider whether its key works. */
export type CheckKey = (connection: AiConnection) => Promise<KeyCheck>;
export const checkKey: CheckKey = ({ provider, apiKey }) => PROVIDERS[provider].check(apiKey);

/** The extractor and tutor on one way of asking, or neither when there is none. */
export function aiOn(connect: ((options: AskOptions) => Ask) | null): StudentAi {
  if (!connect) return { extractor: null, tutor: null };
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
