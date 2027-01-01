import type { FunctionComponent } from 'preact';

const NotFound: FunctionComponent = () => (
  <section>
    <h1>Page not found</h1>
    <a href="/">Home</a>
  </section>
);
NotFound.displayName = 'NotFound';

export default NotFound;
