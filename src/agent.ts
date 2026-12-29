// One reply from a model that may call a tool first. The loop, the streaming and each company's format are the AI SDK's
// (https://ai-sdk.dev): the same code runs any model the user's key reaches, Anthropic's or, through OpenRouter, anyone's.
import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import { APICallError, ToolChoiceViolationError, isStepCount, jsonSchema, streamText, tool as defineTool } from 'ai';
import { AUTO, AUTO_ROUTER, DECLINED, ask, isOpenRouter } from './explain.ts';
import type { AnthropicLanguageModelOptions } from '@ai-sdk/anthropic';
import type { LanguageModel } from 'ai';
import type { LlmTool, OnText } from './explain.ts';

const CACHE = { type: 'ephemeral' } as const; // each round reads the rounds before it from the cache

/** fetch without the SDK's user-agent header: a browser would ask the API to allow it first, and OpenRouter need not. */
const plainFetch: typeof fetch = (url, init) => {
  const headers = new Headers(init?.headers);
  headers.delete('user-agent');
  return fetch(url, { ...init, headers });
};

/** The model `id` for the key's company, set as ask() sets it: high effort, and a safety decline retried on another model. */
function modelFor(apiKey: string, id: string): { model: LanguageModel; providerOptions: Record<string, any> } {
  if (isOpenRouter(apiKey)) return {
    model: createOpenRouter({ apiKey, fetch: plainFetch, compatibility: 'strict' })(id, { reasoning: { effort: 'high' }, ...id === AUTO && { extraBody: { plugins: [AUTO_ROUTER] } } }),
    providerOptions: { openrouter: { cacheControl: CACHE } },
  };
  return {
    model: createAnthropic({ apiKey, fetch: plainFetch, headers: { 'anthropic-dangerous-direct-browser-access': 'true' } })(id),
    providerOptions: { anthropic: { effort: 'high', fallbacks: 'default', cacheControl: CACHE } satisfies AnthropicLanguageModelOptions },
  };
}

/** ask() with a `tool`: the model calls it as often as it likes in up to tool.maxRounds replies, then writes. Returns the last
    reply's text, '' when it was cut off, or DECLINED. `onText` hears the text of the reply under way. A refusal by
    the tool itself (tool.refused) ends the request with that error: the model never gets to write around it. */
export async function askWithTool(system: string, facts: object, apiKey: string, model: string, tool: LlmTool, onText: OnText = () => {}): Promise<string> {
  const api = isOpenRouter(apiKey) ? 'OpenRouter' : 'Anthropic', stop = new AbortController();
  let text = '', reason = '', failed: unknown;
  const { stream } = streamText({
    ...modelFor(apiKey, model),
    instructions: { role: 'system', content: system, providerOptions: { anthropic: { cacheControl: CACHE }, openrouter: { cacheControl: CACHE } } },
    prompt: JSON.stringify(facts, null, 1),
    maxOutputTokens: 16000,
    abortSignal: AbortSignal.any([stop.signal, AbortSignal.timeout(240_000)]),
    tools: { [tool.name]: defineTool({ description: tool.description, inputSchema: jsonSchema(tool.input_schema),
      execute: input => tool.run(input).catch(e => { if (tool.refused) stop.abort(); throw e; }) }) },
    stopWhen: isStepCount(tool.maxRounds + 1),
    prepareStep: ({ stepNumber }) => (stepNumber >= tool.maxRounds ? { toolChoice: 'none' } : {}),
    onError: () => {}, // reported below
  });
  for await (const part of stream) {
    if (part.type === 'start-step') text = '';
    else if (part.type === 'text-delta') onText(text += part.text);
    else if (part.type === 'finish-step') reason = part.finishReason;
    else if (part.type === 'error') failed ??= part.error;
    else if (part.type === 'abort') failed ??= new Error('The answer stopped arriving. Try again.');
  }
  if (tool.refused) throw tool.refused;
  // Some models go on calling the tool when told to stop: then the answer is written from the facts alone.
  if (ToolChoiceViolationError.isInstance(failed)) return ask(system, facts, apiKey, model, onText);
  if (failed) {
    if (!APICallError.isInstance(failed)) throw failed instanceof Error ? failed : new Error(`${api} API error: ${JSON.stringify(failed)}`);
    if (failed.statusCode === 401) throw new Error(`${api} rejected the API key. Check it in the panel settings.`);
    throw new Error(failed.statusCode ? `${api} API error ${failed.statusCode}: ${failed.message}` : `Could not reach the ${api} API (${failed.message}).`);
  }
  if (reason === 'content-filter') return DECLINED;
  return reason === 'length' ? '' : text;
}
