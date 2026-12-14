import { createFileRoute } from '@tanstack/react-router';

import { Today } from '../features/workouts/Today';

/**
 * `/workouts` — the rebuilt chooser (§5.1). The screen itself lives in
 * `features/workouts/Today.tsx`, because the token gate polices that tree and a
 * route file is not a place to draw a page.
 */
export const Route = createFileRoute('/workouts')({ component: Today });
