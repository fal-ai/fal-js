jest.mock("./request", () => {
  const actual = jest.requireActual("./request");
  return {
    ...actual,
    dispatchRequest: jest.fn(),
  };
});

import { createFalClient } from "./client";
import { dispatchRequest } from "./request";

describe("stream headers", () => {
  beforeEach(() => {
    (dispatchRequest as jest.Mock).mockReset();
    (dispatchRequest as jest.Mock).mockResolvedValue(undefined);
  });

  it("includes the packed tags header when tags are provided", async () => {
    const client = createFalClient({ credentials: "test-key" });
    await client.stream("fal-ai/fast-sdxl", {
      input: { prompt: "hello" },
      tags: { team: "design", env: "prod" },
    });

    expect(dispatchRequest).toHaveBeenCalledTimes(1);
    const call = (dispatchRequest as jest.Mock).mock.calls[0][0];
    expect(call.options.headers["x-fal-tags"]).toBe("team=design,env=prod");
  });

  it("omits the tags header when tags are not provided", async () => {
    const client = createFalClient({ credentials: "test-key" });
    await client.stream("fal-ai/fast-sdxl", {
      input: { prompt: "hello" },
    });

    expect(dispatchRequest).toHaveBeenCalledTimes(1);
    const call = (dispatchRequest as jest.Mock).mock.calls[0][0];
    expect(call.options.headers["x-fal-tags"]).toBeUndefined();
  });
});

describe("FalStream abort lifecycle", () => {
  beforeEach(() => {
    (dispatchRequest as jest.Mock).mockReset();
    (dispatchRequest as jest.Mock).mockImplementation(
      jest.requireActual("./request").dispatchRequest,
    );
  });

  afterEach(() => {
    (dispatchRequest as jest.Mock).mockReset();
  });

  it("does not open a direct stream when the signal is already aborted", async () => {
    const controller = new AbortController();
    const reason = new Error("pre-aborted");
    controller.abort(reason);
    const fetch = jest.fn(async () => new Response(""));

    const stream = await createFalClient({
      credentials: "test-key",
      fetch,
    }).stream("fal-ai/test", { signal: controller.signal });

    expect(stream.signal.aborted).toBe(true);
    expect(stream.signal.reason).toBe(reason);
    expect(fetch).not.toHaveBeenCalled();
    await expect(stream.done()).resolves.toEqual({});
  });

  it("detaches its abort listener after the stream completes", async () => {
    const controller = new AbortController();
    const fetch = jest.fn(
      async () =>
        new Response('data: {"n":1}\n\n', {
          headers: { "content-type": "text/event-stream" },
        }),
    );
    const stream = await createFalClient({
      credentials: "test-key",
      fetch,
    }).stream("fal-ai/test", { signal: controller.signal });

    await expect(stream.done()).resolves.toEqual({ n: 1 });
    controller.abort(new Error("after completion"));
    expect(stream.signal.aborted).toBe(false);
  });

  it("detaches its abort listener after a stream error", async () => {
    const controller = new AbortController();
    const fetch = jest.fn(
      async () =>
        new Response("failed", {
          status: 500,
          statusText: "Server Error",
          headers: { "content-type": "text/plain" },
        }),
    );
    const stream = await createFalClient({
      credentials: "test-key",
      fetch,
    }).stream("fal-ai/test", { signal: controller.signal });

    await expect(stream.done()).rejects.toMatchObject({ status: 500 });
    controller.abort(new Error("after failure"));
    expect(stream.signal.aborted).toBe(false);
  });
});

describe("queue.streamStatus abortSignal", () => {
  beforeEach(() => {
    (dispatchRequest as jest.Mock).mockReset();
    (dispatchRequest as jest.Mock).mockImplementation(
      jest.requireActual("./request").dispatchRequest,
    );
  });

  afterEach(() => {
    (dispatchRequest as jest.Mock).mockReset();
  });

  it("does not start a request for an already-aborted signal", async () => {
    const controller = new AbortController();
    const reason = new Error("pre-aborted status stream");
    controller.abort(reason);
    const fetch = jest.fn(async () => new Response(""));

    const stream = await createFalClient({
      credentials: "test-key",
      fetch,
    }).queue.streamStatus("fal-ai/test", {
      requestId: "req_123",
      abortSignal: controller.signal,
    });

    expect(stream.signal.aborted).toBe(true);
    expect(stream.signal.reason).toBe(reason);
    expect(fetch).not.toHaveBeenCalled();
    await expect(stream.done()).resolves.toEqual({});
  });

  it("aborts the in-flight status stream when its signal aborts", async () => {
    let bodyController: ReadableStreamDefaultController<Uint8Array> | undefined;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        bodyController = controller;
      },
    });
    let requestSignal: AbortSignal | undefined;
    let requestStarted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      requestStarted = resolve;
    });
    const fetch = jest.fn(async (_url: string, init?: RequestInit) => {
      requestSignal = init?.signal ?? undefined;
      requestStarted();
      return new Response(body, {
        headers: {
          "content-type": "text/event-stream",
          "x-fal-request-id": "req_123",
        },
      });
    });
    const controller = new AbortController();
    const reason = new Error("stop status stream");
    const stream = await createFalClient({
      credentials: "test-key",
      fetch,
    }).queue.streamStatus("fal-ai/test", {
      requestId: "req_123",
      abortSignal: controller.signal,
    });

    try {
      await started;
      controller.abort(reason);

      expect(stream.signal.aborted).toBe(true);
      expect(stream.signal.reason).toBe(reason);
      expect(requestSignal?.aborted).toBe(true);
      await expect(stream.done()).resolves.toEqual({});
    } finally {
      bodyController?.error(new DOMException("aborted", "AbortError"));
      await new Promise(setImmediate);
    }
  });

  it("subscribeToStatus rejects a setup-window abort and aborts the actual FalStream", async () => {
    let bodyController: ReadableStreamDefaultController<Uint8Array> | undefined;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        bodyController = controller;
      },
    });
    const fetch = jest.fn(
      async () =>
        new Response(body, {
          headers: {
            "content-type": "text/event-stream",
            "x-fal-request-id": "req_123",
          },
        }),
    );
    const client = createFalClient({ credentials: "test-key", fetch });
    const originalStreamStatus = client.queue.streamStatus.bind(client.queue);
    let release: () => void = () => undefined;
    let streamSignal: AbortSignal | undefined;
    jest
      .spyOn(client.queue, "streamStatus")
      .mockImplementation(async (...args) => {
        const stream = await originalStreamStatus(...args);
        streamSignal = stream.signal;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return stream;
      });
    const controller = new AbortController();
    const reason = new Error("abort during actual stream setup");
    const result = client.queue.subscribeToStatus("fal-ai/test", {
      requestId: "req_123",
      mode: "streaming",
      abortSignal: controller.signal,
    });

    for (let i = 0; i < 10 && !release; i++) {
      await Promise.resolve();
    }
    controller.abort(reason);
    const state = await Promise.race([
      result.then(
        () => ({ kind: "resolved" as const }),
        (error: unknown) => ({ kind: "rejected" as const, error }),
      ),
      new Promise<{ kind: "pending" }>((resolve) =>
        setImmediate(() => resolve({ kind: "pending" })),
      ),
    ]);
    release();
    try {
      expect(state).toEqual({ kind: "rejected", error: reason });
      await new Promise(setImmediate);
      expect(streamSignal?.aborted).toBe(true);
    } finally {
      bodyController?.error(new DOMException("aborted", "AbortError"));
      await new Promise(setImmediate);
    }
  });
});
