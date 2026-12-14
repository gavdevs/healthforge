import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterContextProvider,
} from '@tanstack/react-router';
import { type RenderResult, render } from '@testing-library/react';
import type { ReactElement } from 'react';

import { routeTree } from '../routeTree.gen';

/**
 * Testing helper for the surfaces that navigate with TanStack `<Link>`.
 *
 * `Link` needs a router in context, and the router needs to know every path it
 * may be asked to build. Rather than hand-listing them (which would rot the
 * moment a route is renamed), this reads the generated tree's real paths and
 * registers each as an empty stub. The router is provided with
 * `RouterContextProvider` and the component under test is rendered as its
 * child, so no page component, loader or query of the real route runs — these
 * tests stay about one surface with the tRPC module mocked.
 */

interface GeneratedTreeNode {
  fullPath?: string;
  children?: Record<string, GeneratedTreeNode>;
}

/** Every full path the app really serves, read from the generated route tree. */
function appPaths(): string[] {
  const root = routeTree as unknown as GeneratedTreeNode;
  const paths: string[] = [];
  const walk = (node: GeneratedTreeNode): void => {
    if (node.fullPath !== undefined) paths.push(node.fullPath);
    for (const child of Object.values(node.children ?? {})) walk(child);
  };
  walk(root);
  return paths;
}

export interface RouterRender extends RenderResult {
  /** Where the memory history currently is — what a click would navigate to. */
  currentPath: () => string;
}

/**
 * Render `ui` with a real-path router in context, so `<Link to="…">` resolves
 * to a genuine route instead of a plain anchor. `path` is where the router
 * thinks it is standing (it decides relative links and `isActive`).
 */
export function renderWithRouter(
  ui: ReactElement,
  { path = '/workouts' }: { path?: string } = {},
): RouterRender {
  const rootRoute = createRootRoute();
  // The path under test is where we stand; the rest exist so links resolve.
  const stubs = appPaths()
    .filter((routePath) => routePath !== path)
    .map((routePath) =>
      createRoute({
        getParentRoute: () => rootRoute,
        path: routePath,
        component: () => null,
      }),
    );
  const here = createRoute({
    getParentRoute: () => rootRoute,
    path,
    component: () => ui,
  });

  const router = createRouter({
    routeTree: rootRoute.addChildren([here, ...stubs]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });

  const result = render(<RouterContextProvider router={router}>{ui}</RouterContextProvider>);

  return {
    ...result,
    currentPath: () => router.state.location.pathname,
  };
}
