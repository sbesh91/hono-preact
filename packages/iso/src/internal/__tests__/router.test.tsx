// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/preact';
import {
  exec,
  LocationProvider,
  Route,
  Router,
  useLocation,
  toUrlPattern,
  useRoute,
} from '../router.js';

beforeEach(() => history.replaceState(null, '', '/movies/7?sort=year'));
afterEach(cleanup);

describe('router adapter', () => {
  const seen: Record<string, unknown>[] = [];
  const Movie = (props: Record<string, unknown>) => {
    seen.push(props);
    return null;
  };
  beforeEach(() => {
    seen.length = 0;
  });

  it('gives a <Route> component searchParams and pathParams', () => {
    render(
      <LocationProvider>
        <Router>
          <Route path="/movies/:id" component={Movie} />
        </Router>
      </LocationProvider>
    );
    expect(seen[0]).toMatchObject({
      path: '/movies/7',
      searchParams: { sort: 'year' },
      pathParams: { id: '7' },
    });
    expect(seen[0]).not.toHaveProperty('query');
    expect(seen[0]).not.toHaveProperty('params');
  });

  it('gives a component directly under <Router> the same names', () => {
    render(
      <LocationProvider>
        <Router>
          <Movie path="/movies/:id" extra="kept" />
        </Router>
      </LocationProvider>
    );
    expect(seen[0]).toMatchObject({
      searchParams: { sort: 'year' },
      pathParams: { id: '7' },
      extra: 'kept',
    });
    expect(seen[0]).not.toHaveProperty('query');
  });

  it('returns the framework names from the hooks, stable across renders', () => {
    const locations: unknown[] = [];
    const routes: unknown[] = [];
    const Probe = () => {
      locations.push(useLocation());
      routes.push(useRoute());
      return null;
    };
    const tree = () => (
      <LocationProvider>
        <Router>
          <Route path="/movies/:id" component={() => <Probe />} />
        </Router>
      </LocationProvider>
    );
    const { rerender } = render(
      <LocationProvider>
        <Probe />
      </LocationProvider>
    );
    rerender(
      <LocationProvider>
        <Probe />
      </LocationProvider>
    );
    expect(locations).toHaveLength(2);
    expect(locations[0]).toBe(locations[1]);
    // Exact: the installed router's own fields must not reach an app.
    expect(locations[0]).toEqual({
      url: '/movies/7?sort=year',
      path: '/movies/7',
      searchParams: { sort: 'year' },
    });

    cleanup();
    routes.length = 0;
    render(tree());
    expect(routes[0]).toMatchObject({
      searchParams: { sort: 'year' },
      pathParams: { id: '7' },
    });
  });

  it.each([
    ['/docs/café', '/docs/caf%C3%A9'],
    ['/docs/Getting Started', '/docs/Getting%20Started'],
    ['/docs/caf%C3%A9', '/docs/caf%C3%A9'],
    ['/é/:naïve/*', '/%C3%A9/:naïve/*'],
  ])('toUrlPattern(%s) is %s', (pattern, expected) => {
    expect(toUrlPattern(pattern)).toBe(expected);
  });

  it('exec fills pathParams and rest, and reports no match', () => {
    expect(exec('/a/1/b/c', '/a/:id/*')).toMatchObject({
      pathParams: { id: '1' },
      rest: '/b/c',
    });
    expect(exec('/a', '/b')).toBeUndefined();
    const props = {
      path: '/x/1',
      searchParams: { q: '1' },
      pathParams: {},
      rest: '',
    };
    expect(exec('/x/1', '/x/:searchParams', props)).toBe(props);
    expect(props).toMatchObject({
      searchParams: { q: '1' },
      pathParams: { searchParams: '1' },
    });
  });
});
