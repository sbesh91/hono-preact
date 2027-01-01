import { defineChannel, serverRoute, liveStream, publish } from 'hono-preact';

// In-process demo state. The Node adapter runs one process, so publish from the
// action reaches the live loader's subscription (several processes need a shared
// backend).
let count = 0;
const counter = defineChannel('counter')();
const route = serverRoute('/');

export const serverLoaders = {
  // A single value, rendered on the server.
  default: route.loader(async () => ({
    message: 'Hello from the Node adapter loader',
    renderedAt: new Date().toISOString(),
  })),
  // A live loader that re-pushes the count on every publish.
  count: route.loader(
    liveStream({
      topic: () => counter.key(),
      load: async (): Promise<{ count: number }> => ({ count }),
    })
  ),
};

export const serverActions = {
  echo: route.action<{ text: string }, { echoed: string }>(
    async (_ctx, input) => ({ echoed: input.text })
  ),
  increment: route.action<Record<string, never>, { count: number }>(
    async () => {
      count += 1;
      publish(counter.key());
      return { count };
    }
  ),
};
