import type { AsyncChannel } from "./async-channel.ts";

interface EmitterLike {
  addListener(event: string, listener: (...args: never[]) => unknown): unknown;
}

interface EventTargetLike {
  addEventListener(event: string, listener: (...args: never[]) => unknown): unknown;
}

interface WebSocketLike {
  onmessage: ((event: unknown) => unknown) | null;
  onclose: ((event?: unknown) => unknown) | null;
  onerror: ((event?: unknown) => unknown) | null;
}

/**
 * Turn what an "error" listener received into a `throw()` on the channel. A DOM-style event object would
 * otherwise become `Error("[object Event]")`, so it is described by its `message`, or else its `type`.
 * Anything else is passed through unchanged.
 */
const forwardError =
  <T>(channel: AsyncChannel<T>) =>
  (reason?: unknown, ...rest: unknown[]): Promise<void> => {
    const event = reason as { type?: unknown; message?: unknown } | null | undefined;
    if (!(reason instanceof Error) && typeof event?.type === "string") {
      const detail = typeof event.message === "string" ? event.message : "";
      return channel.throw(detail || `${event.type} event`);
    }
    return channel.throw(reason as string | undefined, ...rest);
  };

/**
 * Decorate Asynchronous Channel with generic emitter
 * @kind function
 * @name withEmitter
 * @param channel channel to feed
 * @param emitter anything with `addListener` (a Node `EventEmitter`) or, failing that, `addEventListener`
 * (an `EventTarget`, such as an `EventSource`). From an `EventTarget` the item put is the event object.
 * @param data event whose payload is put on the channel
 * @param end event that ends the channel
 * @param error event that queues an error
 */
export const withEmitter = <T, C extends AsyncChannel<T>>(
  channel: C,
  emitter: EmitterLike | EventTargetLike,
  data = "data",
  end = "end",
  error = "error",
): C => {
  const on = (event: string, listener: (...args: never[]) => unknown): void => {
    if ("addListener" in emitter && typeof emitter.addListener === "function") {
      emitter.addListener(event, listener);
    } else {
      (emitter as EventTargetLike).addEventListener(event, listener);
    }
  };
  on(data, (...args: never[]) => {
    void channel.put(...(args as unknown as Parameters<typeof channel.put>)).catch((reason: unknown) => {
      void channel.throw(reason instanceof Error ? reason.message : String(reason));
    });
  });
  on(end, () => channel.break());
  on(error, forwardError(channel));
  return channel;
};

/**
 * Decorate Asynchronous Channel with websocket
 * @kind function
 * @name withWebSocket
 */
export const withWebSocket = <T, C extends AsyncChannel<T>>(channel: C, websocket: WebSocketLike): C => {
  websocket.onmessage = (event: unknown) => {
    void channel.put(event as T).catch((reason: unknown) => {
      void channel.throw(reason instanceof Error ? reason.message : String(reason));
    });
  };
  websocket.onclose = channel.break.bind(channel);
  websocket.onerror = forwardError(channel);
  return channel;
};
