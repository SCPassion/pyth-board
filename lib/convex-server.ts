import { fetchQuery, type NextjsOptions } from "convex/nextjs";
import type {
  ArgsAndOptions,
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
} from "convex/server";

export type SafeConvexResult<T> = { ok: true; data: T } | { ok: false };

/**
 * Safely executes a Convex query on the server during SSR/ISR or sitemap generation.
 * Returns `{ ok: false }` if `NEXT_PUBLIC_CONVEX_URL` is unset or the request fails,
 * so builds, tests, and local development without Convex never crash.
 */
export async function safeFetchConvexQuery<
  Query extends FunctionReference<"query">,
>(
  query: Query,
  args: FunctionArgs<Query>
): Promise<SafeConvexResult<FunctionReturnType<Query>>> {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!url) {
    return { ok: false };
  }

  try {
    const queryArgs = [args, { url }] as unknown as ArgsAndOptions<
      Query,
      NextjsOptions
    >;
    const data = await fetchQuery(query, ...queryArgs);
    return { ok: true, data };
  } catch (error) {
    console.warn("Convex SSR query failed:", error);
    return { ok: false };
  }
}
