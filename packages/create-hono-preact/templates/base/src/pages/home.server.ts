import { serverRoute } from 'hono-preact';

export const serverLoaders = {
  default: serverRoute('/').loader(async () => ({
    message: 'Hello from your hono-preact app!',
    renderedAt: new Date().toISOString(),
  })),
};
