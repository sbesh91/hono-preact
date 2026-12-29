import {
  Blocks,
  BookOpen,
  Boxes,
  Compass,
  Database,
  Map as MapIcon,
  PanelsTopLeft,
  Send,
  Server,
  Shield,
  Table2,
  Wand2,
  type LucideIcon,
} from 'lucide-preact';

export type NavEntry = { title: string; route: string };
export type NavSection = {
  heading: string;
  icon: LucideIcon;
  entries: NavEntry[];
};
export type NavArea = {
  id: 'guide' | 'components';
  label: string;
  icon: LucideIcon;
  basePath: string;
  sections: NavSection[];
};

export const nav: NavArea[] = [
  {
    id: 'guide',
    label: 'Guide',
    icon: BookOpen,
    basePath: '/docs',
    sections: [
      {
        heading: 'Introduction',
        icon: BookOpen,
        entries: [
          { title: 'Overview', route: '/docs' },
          { title: 'Quick Start', route: '/docs/quick-start' },
        ],
      },
      {
        heading: 'Pages & Routing',
        icon: MapIcon,
        entries: [
          { title: 'The Route Table', route: '/docs/routes' },
          { title: 'Layouts & Nesting', route: '/docs/layouts' },
          { title: 'Adding Pages', route: '/docs/pages' },
          { title: 'Head Management', route: '/docs/head' },
          { title: 'Active Links', route: '/docs/active-links' },
        ],
      },
      {
        heading: 'Data',
        icon: Database,
        entries: [
          { title: 'Signals', route: '/docs/signals' },
          { title: 'Server Loaders', route: '/docs/loaders' },
          { title: 'Loading States', route: '/docs/loading-states' },
          { title: 'Reloading Data', route: '/docs/reloading' },
          { title: 'Prefetching', route: '/docs/prefetch' },
          { title: 'Streaming', route: '/docs/streaming' },
          { title: 'Live Loaders', route: '/docs/live-loaders' },
          { title: 'Realtime Channels', route: '/docs/realtime' },
        ],
      },
      {
        heading: 'Mutations',
        icon: Send,
        entries: [
          { title: 'Server Actions', route: '/docs/actions' },
          { title: 'Validation', route: '/docs/validation' },
          { title: 'Optimistic UI', route: '/docs/optimistic-ui' },
          { title: 'Server Caller', route: '/docs/server-caller' },
        ],
      },
      {
        heading: 'View Transitions',
        icon: Wand2,
        entries: [
          { title: 'View Transitions', route: '/docs/view-transitions' },
        ],
      },
      {
        heading: 'Access Control',
        icon: Shield,
        entries: [
          { title: 'Middleware', route: '/docs/middleware' },
          { title: 'Session Channels', route: '/docs/session-channels' },
          { title: 'CSRF Protection', route: '/docs/csrf' },
        ],
      },
      {
        heading: 'Infrastructure',
        icon: Server,
        entries: [
          { title: 'CLI', route: '/docs/cli' },
          { title: 'Vite Config', route: '/docs/vite-config' },
          { title: 'Project Structure', route: '/docs/structure' },
          { title: 'Styling', route: '/docs/styling' },
          { title: 'Testing', route: '/docs/testing' },
          {
            title: 'Composing Hono Middleware',
            route: '/docs/hono-middleware',
          },
          { title: 'WebSockets', route: '/docs/websockets' },
          { title: 'Rooms & Presence', route: '/docs/rooms' },
          { title: 'renderPage', route: '/docs/render-page' },
          { title: 'Link Prefetch', route: '/docs/link-prefetch' },
          { title: 'Build & Deploy', route: '/docs/deployment' },
        ],
      },
    ],
  },
  {
    id: 'components',
    label: 'Components',
    icon: Boxes,
    basePath: '/docs/components',
    sections: [
      {
        heading: 'Getting started',
        icon: Compass,
        entries: [{ title: 'Overview', route: '/docs/components' }],
      },
      {
        heading: 'Overlays',
        icon: PanelsTopLeft,
        entries: [
          { title: 'Dialog', route: '/docs/components/dialog' },
          { title: 'Popover', route: '/docs/components/popover' },
          { title: 'Tooltip', route: '/docs/components/tooltip' },
          { title: 'Menu', route: '/docs/components/menu' },
          { title: 'Context Menu', route: '/docs/components/context-menu' },
          { title: 'Select', route: '/docs/components/select' },
          { title: 'Combobox', route: '/docs/components/combobox' },
          { title: 'Listbox', route: '/docs/components/listbox' },
          { title: 'Toast', route: '/docs/components/toast' },
        ],
      },
      {
        heading: 'Data display',
        icon: Table2,
        entries: [{ title: 'Table', route: '/docs/components/table' }],
      },
      {
        heading: 'Foundations',
        icon: Blocks,
        entries: [
          { title: 'renderElement', route: '/docs/components/render-element' },
          {
            title: 'useControllableState',
            route: '/docs/components/use-controllable-state',
          },
          { title: 'mergeRefs', route: '/docs/components/merge-refs' },
          {
            title: 'useListNavigation',
            route: '/docs/components/use-list-navigation',
          },
          {
            title: 'useTypeahead',
            route: '/docs/components/use-typeahead',
          },
          {
            title: 'useListboxSelection',
            route: '/docs/components/use-listbox-selection',
          },
          { title: 'usePosition', route: '/docs/components/use-position' },
          { title: 'usePositioner', route: '/docs/components/use-positioner' },
          { title: 'useDismiss', route: '/docs/components/use-dismiss' },
          {
            title: 'useFocusReturn',
            route: '/docs/components/use-focus-return',
          },
          {
            title: 'useSafeArea',
            route: '/docs/components/use-safe-area',
          },
          {
            title: 'usePresence',
            route: '/docs/components/use-presence',
          },
        ],
      },
    ],
  },
];
