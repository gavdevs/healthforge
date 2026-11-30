// The mealforge bridge client (FR-11): read-only tRPC-over-HTTP GETs against
// the configured mealforge instance.
//
// Wire shapes verified live 2026-11-29 against a running mealforge: its
// tRPC serves `recipes.list` and `recipes.byId` over plain GET with raw-JSON
// input (no transformer — `?input={"id":58}`, response `{result:{data:…}}`).
// mealforge recipes carry servings but no nutrition; that layer is ours.
//
// Shaped like the food-API clients: injected (env-configured by default,
// stubbed in tests — the suite never touches the network), one clear
// "mealforge unreachable" message instead of raw fetch noise, and null
// detail translated by the caller into not-found. GETs only — the bridge
// never writes to mealforge.

import type { MealforgeRecipeDetail, MealforgeRecipeSummary } from '@healthforge/shared/schemas';
import {
  MealforgeRecipeDetailSchema,
  MealforgeRecipeSummarySchema,
} from '@healthforge/shared/schemas';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

/** A household LAN/Tailnet service, not a rate-limited public API — 5 s. */
const TIMEOUT_MS = 5_000;

export interface MealforgeClient {
  readonly baseUrl: string;
  listRecipes(query?: string, limit?: number): Promise<MealforgeRecipeSummary[]>;
  /** null when mealforge answers "no such recipe" (its byId returns null). */
  getRecipe(id: number): Promise<MealforgeRecipeDetail | null>;
}

const EnvelopeSchema = z.object({ result: z.object({ data: z.unknown() }) });

/** mealforge's tRPC error envelope — surfaced as the message it carries. */
const ErrorEnvelopeSchema = z.object({
  error: z.object({ message: z.string() }),
});

function trimBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

async function fetchTrpc<T>(
  baseUrl: string,
  procedure: string,
  input: Record<string, unknown>,
  parse: (data: unknown) => T,
): Promise<T> {
  const url = `${trimBase(baseUrl)}/trpc/${procedure}?input=${encodeURIComponent(JSON.stringify(input))}`;
  let text: string;
  try {
    const res = await fetch(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    text = await res.text();
    if (res.status >= 400) {
      // mealforge's error envelope carries the zod/tRPC message — use it
      // when readable, else the bare status
      let message = `mealforge answered HTTP ${res.status}`;
      try {
        const err = ErrorEnvelopeSchema.safeParse(JSON.parse(text));
        if (err.success)
          message = `mealforge answered HTTP ${res.status}: ${err.data.error.message}`;
      } catch {
        // non-JSON error body — the bare status stands
      }
      throw new TRPCError({ code: 'BAD_GATEWAY', message });
    }
  } catch (err) {
    if (err instanceof TRPCError) throw err;
    const reason = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    throw new TRPCError({
      code: 'BAD_GATEWAY',
      message: `mealforge unreachable at ${baseUrl} — ${reason}`,
    });
  }

  let envelope: unknown;
  try {
    envelope = JSON.parse(text);
  } catch {
    throw new TRPCError({
      code: 'BAD_GATEWAY',
      message: `mealforge at ${baseUrl} did not answer JSON for ${procedure}`,
    });
  }
  const parsed = EnvelopeSchema.safeParse(envelope);
  if (!parsed.success) {
    throw new TRPCError({
      code: 'BAD_GATEWAY',
      message: `mealforge at ${baseUrl} answered an unreadable ${procedure} payload`,
    });
  }
  try {
    return parse(parsed.data.result.data);
  } catch {
    throw new TRPCError({
      code: 'BAD_GATEWAY',
      message: `mealforge at ${baseUrl} answered a ${procedure} payload this bridge does not understand — mealforge may be a newer shape than HealthForge expects`,
    });
  }
}

export function createMealforgeClient(baseUrl: string): MealforgeClient {
  return {
    baseUrl,
    async listRecipes(query?: string, limit?: number): Promise<MealforgeRecipeSummary[]> {
      const input: Record<string, unknown> = { limit: limit ?? 200 };
      if (query !== undefined && query.trim().length > 0) input.query = query.trim();
      return fetchTrpc(baseUrl, 'recipes.list', input, (data) =>
        MealforgeRecipeSummarySchema.array().parse(data),
      );
    },
    async getRecipe(id: number): Promise<MealforgeRecipeDetail | null> {
      return fetchTrpc(baseUrl, 'recipes.byId', { id }, (data) => {
        if (data === null) return null; // mealforge's "no such recipe"
        return MealforgeRecipeDetailSchema.parse(data);
      });
    },
  };
}

/** The env-configured client, or null when the bridge is disabled (FR-11). */
export function defaultMealforgeClient(): MealforgeClient | null {
  const baseUrl = process.env.MEALFORGE_URL?.trim();
  if (baseUrl === undefined || baseUrl.length === 0) return null;
  return createMealforgeClient(baseUrl);
}
