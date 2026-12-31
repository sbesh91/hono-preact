import { useViewTransitionLifecycle, type LayoutProps } from 'hono-preact';

function isDocsPath(p: string | undefined): boolean {
  return p === '/docs' || (p?.startsWith('/docs/') ?? false);
}

// Wraps every route, so it is mounted across every navigation. The docs
// transition rule lives here because a hook in DocsLayout would miss the
// navigation into /docs: it is not mounted yet when the transition starts.
export default function RootLayout({ children }: LayoutProps) {
  useViewTransitionLifecycle({
    onBeforeTransition: ({ to, from, types }) => {
      const toDocs = isDocsPath(to);
      const fromDocs = isDocsPath(from);
      // `docs` replaces the global page slide with a calm fade + subtle zoom for
      // any navigation touching /docs (root.css).
      if (toDocs || fromDocs) types.push('docs');
      // `docs-within` marks the case where the sidebar is present in BOTH
      // snapshots and should stay frozen. Entering or leaving docs it is
      // captured on only one side, where freezing it would leave the old sidebar
      // stuck on screen, so there it falls back to the default fade.
      if (toDocs && fromDocs) types.push('docs-within');
    },
  });
  return <>{children}</>;
}
