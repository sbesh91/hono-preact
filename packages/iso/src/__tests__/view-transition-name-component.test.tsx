// @vitest-environment happy-dom
import { afterEach, describe, it, expect } from 'vitest';
import { act, cleanup, render } from '@testing-library/preact';
import { signal } from '@preact/signals';
import type { CSSProperties, HTMLAttributes, VNode } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { ViewTransitionName } from '../view-transition-name.js';

afterEach(cleanup);

const first = (container: Element) =>
  container.firstElementChild as HTMLElement;
// happy-dom does not know these properties: an object style lands on the
// camelCase key, a string style on the dashed one. A browser keeps them in step.
const vtName = (el: HTMLElement) =>
  Reflect.get(el.style, 'viewTransitionName') ||
  el.style.getPropertyValue('view-transition-name');
const vtClass = (el: HTMLElement) =>
  Reflect.get(el.style, 'viewTransitionClass');

describe('<ViewTransitionName>', () => {
  it('renders a named div by default', () => {
    const el = first(
      render(<ViewTransitionName name="hero">child</ViewTransitionName>)
        .container
    );
    expect(el.tagName).toBe('DIV');
    expect(vtName(el)).toBe('hero');
    expect(el.textContent).toBe('child');
  });

  it('names the render element and keeps its props', () => {
    const el = first(
      render(
        <ViewTransitionName name="post-1" render={<article class="card" />}>
          body
        </ViewTransitionName>
      ).container
    );
    expect(el.tagName).toBe('ARTICLE');
    expect(el.getAttribute('class')).toBe('card');
    expect(vtName(el)).toBe('post-1');
    expect(el.textContent).toBe('body');
  });

  it('passes the style to a render function', () => {
    const el = first(
      render(
        <ViewTransitionName
          name="hero"
          render={(props) => <a {...props} href="/x" />}
        />
      ).container
    );
    expect(el.getAttribute('href')).toBe('/x');
    expect(vtName(el)).toBe('hero');
  });

  it('names an element inside a component that forwards its props', () => {
    const Card = (props: HTMLAttributes<HTMLDivElement>) => <div {...props} />;
    const el = first(
      render(<ViewTransitionName name="card-1" render={<Card id="c" />} />)
        .container
    );
    expect(el.id).toBe('c');
    expect(vtName(el)).toBe('card-1');
  });

  it('is in the server HTML', () => {
    expect(
      renderToString(
        <ViewTransitionName name="hero" groupClass="card" render={<p />} />
      )
    ).toBe(
      '<p style="view-transition-name:hero;view-transition-class:card;"></p>'
    );
  });

  it.each<[string, string | string[], string]>([
    ['a string', 'post', 'post'],
    ['several in one string', 'a b', 'a b'],
    ['an array', ['a', 'b'], 'a b'],
  ])('sets groupClass from %s', (_label, groupClass, expected) => {
    const el = first(
      render(<ViewTransitionName name="hero" groupClass={groupClass} />)
        .container
    );
    expect(vtClass(el)).toBe(expected);
  });
});

describe('<ViewTransitionName> and the element’s own style', () => {
  const at = (name: string | null, render: VNode) => (
    <ViewTransitionName name={name} render={render} />
  );

  it.each<[string, (color: string) => string | CSSProperties]>([
    ['an object', (color) => ({ color })],
    ['a string', (color) => `color: ${color}`],
    ['a string ending in a semicolon', (color) => `color: ${color};`],
  ])('merges into %s, through updates and a cleared name', (_label, style) => {
    const { container, rerender } = render(
      at('hero', <p style={style('red')} />)
    );
    const el = first(container);
    expect([el.style.color, vtName(el)]).toEqual(['red', 'hero']);

    rerender(at('hero', <p style={style('blue')} />));
    expect([el.style.color, vtName(el)]).toEqual(['blue', 'hero']);

    rerender(at(null, <p style={style('blue')} />));
    expect([el.style.color, vtName(el)]).toEqual(['blue', '']);
  });

  it('merges into a signal, and follows it', () => {
    const style = signal<CSSProperties>({ color: 'red' });
    const el = first(render(at('hero', <p style={style} />)).container);
    expect([el.style.color, vtName(el)]).toEqual(['red', 'hero']);
    act(() => {
      style.value = { color: 'blue' };
    });
    expect([el.style.color, vtName(el)]).toEqual(['blue', 'hero']);
  });

  it('wins over a name in the style, and leaves it alone when null', () => {
    const own = <p style={{ viewTransitionName: 'mine' }} />;
    expect(vtName(first(render(at('hero', own)).container))).toBe('hero');
    cleanup();
    expect(vtName(first(render(at(null, own)).container))).toBe('mine');
  });
});

describe('<ViewTransitionName> with nothing to merge', () => {
  it.each<[string, VNode | undefined]>([
    ['no render element', undefined],
    ['no style', <div />],
    ['a null style', Object.assign(<div />, { props: { style: null } })],
  ])('renders with %s, and adds no style without a name', (_label, el) => {
    const html = (name: string | null) =>
      renderToString(<ViewTransitionName name={name} render={el} />);
    expect(html('hero')).toBe('<div style="view-transition-name:hero;"></div>');
    expect(html(null)).toBe('<div></div>');
  });
});

describe('<ViewTransitionName> escaping', () => {
  const html = (name: string, style?: string) =>
    renderToString(
      <ViewTransitionName
        name={name}
        groupClass={name}
        render={<p style={style} />}
      />
    );

  it.each(['post-1', '--x', '_a', 'match-element', 'café'])(
    'leaves the valid name %s as it is',
    (name) => {
      expect(html(name)).toContain(`view-transition-name:${name};`);
    }
  );

  it.each([
    ['docs/intro', 'docs\\2f intro'],
    ['v1.2', 'v1\\2e 2'],
    ['3f2a', '\\33 f2a'],
    ['-3a', '-\\33 a'],
  ])('escapes %s so the browser accepts it', (name, escaped) => {
    expect(html(name)).toContain(`view-transition-name:${escaped};`);
    expect(html(name)).toContain(`view-transition-class:${escaped};`);
  });

  it.each([undefined, 'color:red'])(
    'cannot add declarations (own style: %s)',
    (style) => {
      expect(html('x;background:url(evil)', style)).not.toContain(
        ';background'
      );
    }
  );
});
