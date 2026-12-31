// The typing of `serverRoute`: what a bound unit infers from its route, and what
// a routeless unit (`serverRoute()`) offers.
import { expectTypeOf } from 'vitest';
import { serverRoute, liveStream } from '../server-route.js';
import { defineChannel } from '../define-channel.js';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { ActionRef } from '../action.js';
import type { LoaderCtx, LoaderRef } from '../define-loader.js';
import type { RouteParams } from '../internal/typed-routes.js';
import type { SocketRef } from '../define-socket.js';
import type { RoomRef } from '../define-room.js';

declare const PageSearch: StandardSchemaV1<unknown, { page: number }>;

function _probes() {
  const route = serverRoute('/board/:projectId');
  const boardChannel = defineChannel('board/:projectId')<{ n: number }>();

  // liveStream implies live: true; no explicit flag needed.
  const ref = route.loader(
    liveStream({
      topic: (_ctx) => boardChannel.key({ projectId: 'p1' }),
      load: async () => ({ count: 1 }),
    })
  );

  // Streaming ref: `Boundary` is a collect-mode host; `useData` takes
  // `(initial, reduce)` (the live arm) and accumulating `View` is available.
  expectTypeOf(ref.useData).toBeFunction();
  expectTypeOf(ref.Boundary).not.toBeNever();
  ref.View<number[]>(
    (s) => {
      if (s.status === 'open' || s.status === 'closed') {
        expectTypeOf(s.data).toEqualTypeOf<number[]>();
      }
      return null;
    },
    { initial: [], reduce: (acc) => acc }
  );

  // Inline callbacks get the route's params, with or without options.
  route.loader(
    liveStream({
      topic: (ctx) => {
        expectTypeOf(ctx.location.pathParams).toEqualTypeOf<{
          projectId: string;
        }>();
        return boardChannel.key({
          projectId: ctx.location.pathParams.projectId,
        });
      },
      load: async (ctx) => ctx.location.pathParams.projectId,
    })
  );
  route.loader(
    liveStream({
      topic: (ctx) =>
        boardChannel.key({ projectId: ctx.location.pathParams.projectId }),
      load: async (ctx) => {
        expectTypeOf(ctx.location.searchParams).toEqualTypeOf<{
          page: number;
        }>();
        return ctx.location.pathParams.projectId;
      },
    }),
    { searchSchema: PageSearch }
  );

  // A callback written elsewhere names its ctx with an explicit C annotation.
  route.loader(
    liveStream<{ count: number }, LoaderCtx<RouteParams<'/board/:projectId'>>>({
      topic: (ctx) => {
        expectTypeOf(ctx.location.pathParams.projectId).toEqualTypeOf<string>();
        return boardChannel.key({
          projectId: ctx.location.pathParams.projectId,
        });
      },
      load: async () => ({ count: 1 }),
    })
  );

  // .socket: Incoming/Outgoing infer through the arm; the ref carries them.
  const sock = route.socket<{ ping: true }, { pong: true }>({
    message(socket, msg) {
      expectTypeOf(msg).toEqualTypeOf<{ ping: true }>();
      expectTypeOf(socket.send).parameter(0).toEqualTypeOf<{ pong: true }>();
    },
  });
  expectTypeOf(sock).toEqualTypeOf<
    SocketRef<{ ping: true }, { pong: true }, { projectId: string }>
  >();

  // .room: ctx.params is typed from the CHANNEL pattern, not the route.
  const room = route.room(boardChannel, {
    onJoin(conn, ctx) {
      expectTypeOf(ctx.params).toEqualTypeOf<{ projectId: string }>();
      expectTypeOf(conn.broadcast).parameter(0).toEqualTypeOf<{ n: number }>();
    },
  });
  expectTypeOf(room).toEqualTypeOf<
    RoomRef<{ n: number }, { n: number }, void, { projectId: string }>
  >();
}

function _loaderOptions() {
  const route = serverRoute('/board/:projectId');
  route.loader(async () => 1, { cacheKeyParams: '*' });
  // @ts-expect-error an unknown option is an error on its own
  route.loader(async () => 1, { cacheKeyParam: '*' });
  // @ts-expect-error and beside a schema
  route.loader(async () => 1, { searchSchema: PageSearch, cacheKeyParam: '*' });
}

function _routeless() {
  const standalone = serverRoute();

  const single = standalone.loader(async (ctx) => {
    expectTypeOf(ctx).not.toHaveProperty('location');
    return { n: 1 };
  });
  expectTypeOf(single).toEqualTypeOf<LoaderRef<{ n: number }, false>>();
  const stream = standalone.loader(async function* () {
    yield 1;
  });
  expectTypeOf(stream).toEqualTypeOf<LoaderRef<number, true>>();
  // There is no location to validate or key a cache on.
  // @ts-expect-error no path params without a route
  standalone.loader(async () => 1, { paramsSchema: PageSearch });
  // @ts-expect-error no search params without a route
  standalone.loader(async () => 1, { searchSchema: PageSearch });
  // @ts-expect-error no location to key on
  standalone.loader(async () => 1, { cacheKeyParams: '*' });

  expectTypeOf(
    standalone.action(async (_ctx, payload: { x: number }) => payload.x)
  ).toEqualTypeOf<ActionRef<{ x: number }, number, never>>();
  expectTypeOf(
    standalone.socket<{ ping: true }, { pong: true }>({})
  ).toEqualTypeOf<SocketRef<{ ping: true }, { pong: true }>>();
  const lobby = defineChannel('lobby/:id')<{ n: number }>();
  expectTypeOf(standalone.room(lobby, {})).toEqualTypeOf<
    RoomRef<{ n: number }, { n: number }, void, { id: string }>
  >();
}

function _routeArgument(maybe: '/board/:projectId' | undefined) {
  // @ts-expect-error a route that may be missing is not a routeless unit
  serverRoute(maybe);
}

void _probes;
void _loaderOptions;
void _routeless;
void _routeArgument;
