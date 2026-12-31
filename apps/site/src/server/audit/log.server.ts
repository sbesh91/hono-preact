// A src/server registry module: route-less server units that live in the
// blessed `src/server` folder (organized by domain, here `audit/`) instead of
// next to a route's view. The build globs everything under `src/server/**` into
// the server bundle, so these register without a `server:` route field.
//
// `serverRoute()` takes no route here: these units belong to no page, so they run
// behind the app-level `use` and their own `use`, never a page's.
import { serverRoute } from 'hono-preact';
import { recentAudit } from '../../demo/audit-log.js';

const shared = serverRoute();

export const serverLoaders = {
  // Latest audit entries, callable from any page via its client stub.
  recent: shared.loader(
    async (): Promise<{ entries: string[] }> => ({ entries: recentAudit() })
  ),
};

export const serverActions = {
  record: shared.action(async (_ctx, note: unknown) => ({ recorded: note })),
};
