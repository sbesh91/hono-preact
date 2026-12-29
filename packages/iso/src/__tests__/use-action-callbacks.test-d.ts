import { describe, it, expectTypeOf } from 'vitest';
import { useAction } from '../action.js';
import type {
  ActionRef,
  UseActionOptions,
  UseActionResult,
} from '../action.js';
import type { Serialize } from '../internal/serialize.js';

type Payload = { id: string };
type Result = { count: number };
type DenyData = { reason: 'quota' };

// Declared rather than built, so these assertions stay about option typing.
declare const stub: ActionRef<Payload, Result, never, DenyData>;

describe('useAction callback parameter inference', () => {
  it('types every callback without annotations', () => {
    useAction(stub, {
      onMutate: (payload) => {
        expectTypeOf(payload).toEqualTypeOf<Payload>();
      },
      onSuccess: (data, payload) => {
        expectTypeOf(data).toEqualTypeOf<Serialize<Result>>();
        expectTypeOf(payload).toEqualTypeOf<Payload>();
      },
      onError: (failure, payload) => {
        expectTypeOf(failure.kind).toEqualTypeOf<
          'deny' | 'aborted' | 'error'
        >();
        expectTypeOf(payload).toEqualTypeOf<Payload>();
        if (failure.kind === 'deny') {
          expectTypeOf(failure.deny.data).toEqualTypeOf<DenyData | undefined>();
        } else {
          expectTypeOf(failure.error).toEqualTypeOf<Error>();
        }
      },
    });
  });

  it('types the stub method form the same way', () => {
    stub.useAction({
      onSuccess: (data) => {
        expectTypeOf(data).toEqualTypeOf<Serialize<Result>>();
      },
      onError: (failure, payload) => {
        expectTypeOf(payload).toEqualTypeOf<Payload>();
        if (failure.kind === 'deny') {
          expectTypeOf(failure.deny.data).toEqualTypeOf<DenyData | undefined>();
        }
      },
    });
  });

  it('lets a wrapper hook forward its options', () => {
    function useTracked<TPayload, TResult, TChunk, TDenyData>(
      action: ActionRef<TPayload, TResult, TChunk, TDenyData>,
      options?: UseActionOptions<TPayload, TResult, TChunk, TDenyData>
    ): UseActionResult<TPayload, TResult, TDenyData> {
      return useAction(action, {
        ...options,
        onError: (failure, payload) => options?.onError?.(failure, payload),
      });
    }
    expectTypeOf(useTracked(stub)).toEqualTypeOf<
      UseActionResult<Payload, Result, DenyData>
    >();
  });
});
