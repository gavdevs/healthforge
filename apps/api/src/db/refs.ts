// The one definition of a server-assigned diary reference (Lightfare contract
// v1 rev 2). A row this server writes — web, MCP, or the copy-meal/copy-day
// paths — must be keyable by the phone the moment it is written, so every such
// write stamps `client_ref = 'hf:<id>:<created_at>'` in the same transaction as
// its insert (tasks.md §1b).
//
// Migration 0010 gave every older row the same string from the same two columns.
// The migration is static SQL, so the shared definition is this constant: the
// shipped file contains it verbatim, `refFor` produces the same string in JS,
// and migrations.test.ts asserts both — the file still containing the exact
// expression, and SQLite evaluating that expression to `refFor`'s output for
// real rows. Neither side can move without the other failing a test.

/** The ref expression 0010 executes, verbatim (id and created_at of the row). */
export const CLIENT_REF_SQL = "'hf:' || `id` || ':' || `created_at`";

/** A server-assigned ref: `hf:<id>:<created_at>`, created_at in epoch ms. */
export function refFor(id: number, createdAt: number | Date): string {
  const ms = createdAt instanceof Date ? createdAt.getTime() : createdAt;
  return `hf:${id}:${ms}`;
}
