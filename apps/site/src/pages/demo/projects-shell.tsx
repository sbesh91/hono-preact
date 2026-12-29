import type { LayoutProps } from 'hono-preact';
import {
  buildPath,
  useAction,
  useNavigate,
  NavLink,
  useRouteMatch,
  useViewTransitionName,
} from 'hono-preact';
import { toast } from 'hono-preact-ui';
import type { FunctionComponent } from 'preact';
import { ActivityBar } from '../../components/demo/ActivityBar.js';
import { mutateFailureMessage } from '../../components/demo/mutate-failure-message.js';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { serverLoaders } from './projects-shell.server.js';
import { serverActions as authActions } from '../../server/session/auth.server.js';
import type { ShellData } from './projects-shell.server.js';

// Per-project bullet: static (every row has one).
const SidebarDot: FunctionComponent = () => (
  <span class="h-2 w-2 rounded-[3px] bg-accent" />
);

const shellLoader = serverLoaders.default;

function Sidebar({
  data,
  children,
}: {
  data: ShellData;
  children: LayoutProps['children'];
}) {
  const navigate = useNavigate();
  // Typed match instead of the tolerant pathParams read: null off the
  // projects subtree, the typed { projectId } inside it (exact: false keeps
  // the sidebar lit on nested task pages).
  const match = useRouteMatch('/demo/projects/:projectId', { exact: false });
  const activeSlug = match?.projectId ?? null;

  // Sliding active indicator, driven by the view transition. ONE persistent
  // element carries the (unique) view-transition-name and is positioned over the
  // active row by measuring the live DOM. On a project nav the layout effect
  // moves it to the new row inside the same render the VT captures, so the
  // browser morphs it from the old row to the new one — gliding alongside the
  // board's own transition.
  //
  // Persistence is the whole trick: the earlier per-row pill (rendered only on
  // the active row) remounted every nav, and that freshly-mounted element got
  // its VT group cancelled ~30ms in by the post-nav flush. A single element that
  // never unmounts survives that flush, so its group is not cancelled. No CSS
  // transition here: the VT owns the motion.
  const indicatorNameRef = useViewTransitionName('demo-sidebar-active');
  const navRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const nav = navRef.current;
    const ind = nav?.querySelector<HTMLElement>('[data-active-indicator]');
    if (!nav || !ind) return;
    const place = (row: HTMLElement) => {
      ind.style.transform = `translate(${row.offsetLeft}px, ${row.offsetTop}px)`;
      ind.style.width = `${row.offsetWidth}px`;
      ind.style.height = `${row.offsetHeight}px`;
    };
    const row = activeSlug
      ? nav.querySelector<HTMLElement>(`[data-slug="${activeSlug}"]`)
      : null;
    if (!row) {
      // Off the projects subtree (e.g. the index page): hide it.
      ind.style.opacity = '0';
      return;
    }
    place(row);
    ind.style.opacity = '1';
    // On narrow screens the rows are a sideways-scrolling strip: keep the
    // active one in view.
    nav.scrollLeft = row.offsetLeft - (nav.clientWidth - row.offsetWidth) / 2;
    // The rows move when the sidebar turns into that strip (and back).
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => place(row));
    ro.observe(nav);
    return () => ro.disconnect();
  }, [activeSlug, data.projects.length]);

  const logout = useAction(authActions.logout, {
    onSuccess: () => {
      navigate('/demo/login', { replace: true });
    },
    // A failed sign-out has no visible symptom of its own: the page stays put,
    // which is also what a slow one looks like. Say so rather than leaving the
    // visitor to discover on the next page load that they are still signed in.
    onError: (failure) => {
      if (failure.kind === 'aborted') return;
      toast.error(`Sign out failed: ${mutateFailureMessage(failure)}`);
    },
  });

  return (
    <div class="grid min-h-screen grid-cols-1 grid-rows-[auto_1fr] bg-background text-foreground lg:grid-cols-[208px_1fr] lg:grid-rows-none">
      <aside class="demo-sidebar flex flex-wrap items-center justify-between gap-y-2 border-b border-border bg-surface-subtle px-3 py-2 lg:sticky lg:top-0 lg:h-screen lg:flex-col lg:flex-nowrap lg:items-stretch lg:justify-start lg:gap-y-0 lg:self-start lg:border-b-0 lg:border-r lg:py-3">
        <a
          href="/demo/projects"
          class="flex items-center gap-2 px-1.5 py-1 lg:mb-4"
        >
          <span class="h-6 w-6 rounded-md bg-gradient-to-tr from-brand-orange to-magenta-500" />
          <span class="font-bold tracking-tight">Tasks</span>
        </a>
        <p class="hidden px-2 pb-1.5 text-[11px] font-bold uppercase tracking-wider text-muted lg:block">
          Projects
        </p>
        <nav
          ref={navRef}
          aria-label="Projects"
          class="relative isolate order-last flex w-full gap-0.5 overflow-x-auto overflow-y-hidden p-1 [scrollbar-width:none] lg:order-none lg:p-0 lg:flex-col lg:overflow-visible"
        >
          {/* The sliding highlight: a single persistent element the view
              transition morphs between rows (positioned by the effect above).
              -z-10 (under the isolate context) keeps it behind the row text. A
              plain tinted pill — its rounded shape reads cleanly as it glides,
              with no left stripe fighting the corners. */}
          <span
            ref={indicatorNameRef}
            data-active-indicator
            aria-hidden
            class="pointer-events-none absolute left-0 top-0 -z-10 rounded-lg bg-accent/10 opacity-0"
          />
          {data.projects.map((p) => (
            <NavLink
              key={p.id}
              href={buildPath('/demo/projects/:projectId', {
                projectId: p.slug,
              })}
              exact={false}
              data-slug={p.slug}
              class="flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] font-medium pointer-coarse:py-2"
              activeClass="text-accent"
              inactiveClass="text-foreground hover:bg-foreground/5"
            >
              <SidebarDot />
              {p.name}
              <span class="ml-auto text-[11px] text-muted">{p.taskCount}</span>
            </NavLink>
          ))}
        </nav>
        <div class="hidden flex-1 lg:block" />
        {data.user && (
          <div class="flex min-w-0 items-center gap-2 px-2 lg:mt-2 lg:border-t lg:border-border lg:py-2">
            <span class="grid h-6 w-6 place-items-center rounded-full bg-accent text-[11px] font-bold text-accent-foreground">
              {data.user.name.charAt(0).toUpperCase()}
            </span>
            <span class="min-w-0 max-w-40 truncate text-[12.5px] font-semibold">
              {data.user.name}
            </span>
            <button
              type="button"
              class="ml-auto shrink-0 py-1.5 text-[11px] text-muted underline"
              onClick={() => logout.mutate({})}
              disabled={logout.pending}
            >
              {logout.pending ? '...' : 'log out'}
            </button>
          </div>
        )}
      </aside>
      <main class="min-w-0 pb-20 lg:pb-0">{children}</main>
    </div>
  );
}

const ShellView = shellLoader.View<{ children: LayoutProps['children'] }>(
  ({ data }, { children }) =>
    data ? (
      <Sidebar data={data} children={children} />
    ) : (
      <div class="p-6 text-muted">Loading...</div>
    )
);

export default function ProjectsShell({ children }: LayoutProps) {
  return (
    <>
      <ShellView children={children} />
      <ActivityBar />
    </>
  );
}
