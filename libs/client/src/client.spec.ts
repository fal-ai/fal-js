import { buildUrl } from "./request";

describe("The function test suite", () => {
  it("should build the URL with a function username/app-alias", () => {
    const alias = "fal-ai/text-to-image";
    const url = buildUrl(alias);
    expect(url).toMatch(`fal.run/${alias}`);
  });
});

jest.mock("./request", () => {
  const actual = jest.requireActual("./request");
  return {
    ...actual,
    dispatchRequest: jest.fn(),
  };
});

import { createFalClient } from "./client";
import { dispatchRequest } from "./request";

describe("client.run headers", () => {
  beforeEach(() => {
    (dispatchRequest as jest.Mock).mockReset();
    (dispatchRequest as jest.Mock).mockResolvedValue({
      data: { image: "https://example.com/image.png" },
      requestId: "req_123",
    });
  });

  it("includes startTimeout header when provided", async () => {
    const client = createFalClient({ credentials: "test-key" });
    await client.run("fal-ai/fast-sdxl", {
      input: { prompt: "hello" },
      startTimeout: 30,
    });

    expect(dispatchRequest).toHaveBeenCalledTimes(1);
    const call = (dispatchRequest as jest.Mock).mock.calls[0][0];
    expect(call.headers["x-fal-request-start-timeout"]).toBe("30");
  });

  it("omits startTimeout header when not provided", async () => {
    const client = createFalClient({ credentials: "test-key" });
    await client.run("fal-ai/fast-sdxl", {
      input: { prompt: "hello" },
    });

    expect(dispatchRequest).toHaveBeenCalledTimes(1);
    const call = (dispatchRequest as jest.Mock).mock.calls[0][0];
    expect(call.headers["x-fal-request-start-timeout"]).toBeUndefined();
  });

  it("includes the packed tags header when tags are provided", async () => {
    const client = createFalClient({ credentials: "test-key" });
    await client.run("fal-ai/fast-sdxl", {
      input: { prompt: "hello" },
      tags: { team: "design", env: "prod" },
    });

    expect(dispatchRequest).toHaveBeenCalledTimes(1);
    const call = (dispatchRequest as jest.Mock).mock.calls[0][0];
    expect(call.headers["x-fal-tags"]).toBe("team=design,env=prod");
  });

  it("omits the tags header when tags are not provided", async () => {
    const client = createFalClient({ credentials: "test-key" });
    await client.run("fal-ai/fast-sdxl", {
      input: { prompt: "hello" },
    });

    expect(dispatchRequest).toHaveBeenCalledTimes(1);
    const call = (dispatchRequest as jest.Mock).mock.calls[0][0];
    expect(call.headers["x-fal-tags"]).toBeUndefined();
  });

  it("throws error when startTimeout is <= 1 second", async () => {
    const client = createFalClient({ credentials: "test-key" });
    await expect(
      client.run("fal-ai/fast-sdxl", {
        input: { prompt: "hello" },
        startTimeout: 1,
      }),
    ).rejects.toThrow("Timeout must be greater than 1 seconds");

    await expect(
      client.run("fal-ai/fast-sdxl", {
        input: { prompt: "hello" },
        startTimeout: 0,
      }),
    ).rejects.toThrow("Timeout must be greater than 1 seconds");
  });
});

describe("client.subscribe abort lifecycle", () => {
  const submitUrl = "https://queue.fal.run/fal-ai/test";
  const streamUrl = `${submitUrl}/requests/req_123/status/stream?logs=0`;
  const resultUrl = `${submitUrl}/requests/req_123`;
  const completed = { status: "COMPLETED", request_id: "req_123" };
  const jsonResponse = (body: unknown) =>
    new Response(JSON.stringify(body), {
      headers: {
        "content-type": "application/json",
        "x-fal-request-id": "req_123",
      },
    });
  const completedEventStream = () =>
    new Response(`data: ${JSON.stringify(completed)}\n\n`, {
      headers: { "content-type": "text/event-stream" },
    });

  beforeEach(() => {
    (dispatchRequest as jest.Mock).mockReset();
    (dispatchRequest as jest.Mock).mockImplementation(
      jest.requireActual("./request").dispatchRequest,
    );
  });

  afterEach(() => {
    (dispatchRequest as jest.Mock).mockReset();
  });

  it("returns the result for a completed stream when an abort signal is attached", async () => {
    const fetch = jest.fn(async (url: string) => {
      if (url === submitUrl) {
        return jsonResponse({
          ...completed,
          status: "IN_QUEUE",
          queue_position: 0,
        });
      }
      if (url === streamUrl) {
        return completedEventStream();
      }
      if (url === resultUrl) {
        return jsonResponse({ image: "https://example.com/result.png" });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const controller = new AbortController();

    const result = await createFalClient({
      credentials: "test-key",
      fetch: fetch as unknown as typeof globalThis.fetch,
    }).subscribe("fal-ai/test", {
      mode: "streaming",
      abortSignal: controller.signal,
    });

    expect(result).toEqual({
      data: { image: "https://example.com/result.png" },
      requestId: "req_123",
    });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      submitUrl,
      streamUrl,
      resultUrl,
    ]);
  });

  it("forwards abortSignal to result retrieval and rejects if aborted during it", async () => {
    let releaseResult: (response: Response) => void = () => undefined;
    let resultStarted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      resultStarted = resolve;
    });
    const fetch = jest.fn(async (url: string, init?: RequestInit) => {
      if (url === submitUrl) {
        return jsonResponse({
          ...completed,
          status: "IN_QUEUE",
          queue_position: 0,
        });
      }
      if (url === streamUrl) {
        return completedEventStream();
      }
      if (url === resultUrl) {
        resultStarted();
        return new Promise<Response>((resolve, reject) => {
          releaseResult = resolve;
          const signal = init?.signal;
          if (signal?.aborted) {
            reject(signal.reason);
            return;
          }
          signal?.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const controller = new AbortController();
    const reason = new Error("stop waiting for result");
    const promise = createFalClient({
      credentials: "test-key",
      fetch: fetch as unknown as typeof globalThis.fetch,
    }).subscribe("fal-ai/test", {
      mode: "streaming",
      abortSignal: controller.signal,
    });

    await started;
    controller.abort(reason);
    const state = await Promise.race([
      promise.then(
        () => ({ kind: "resolved" as const }),
        (error: unknown) => ({ kind: "rejected" as const, error }),
      ),
      new Promise<{ kind: "pending" }>((resolve) =>
        setImmediate(() => resolve({ kind: "pending" })),
      ),
    ]);
    releaseResult(jsonResponse({ image: "late-result" }));
    await promise.catch(() => undefined);

    expect(state).toEqual({ kind: "rejected", error: reason });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      submitUrl,
      streamUrl,
      resultUrl,
    ]);
  });
});
