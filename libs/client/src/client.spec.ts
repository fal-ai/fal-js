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

import { createFalClient, type FalClient } from "./client";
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

describe("client.subscribe streaming result", () => {
  const submitUrl = "https://queue.fal.run/fal-ai/test";
  const streamUrl = `${submitUrl}/requests/req_123/status/stream?logs=0&fal_response=true`;
  const resultUrl = `${submitUrl}/requests/req_123`;
  const completed = { status: "COMPLETED", request_id: "req_123" };
  const output = { text: "hello 👋" };

  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: {
        "content-type": "application/json",
        "x-fal-request-id": "req_123",
      },
    });

  const eventStreamSplitInsideEmoji = (event: unknown) => {
    const bytes = new TextEncoder().encode(
      `data: ${JSON.stringify(event)}\n\n`,
    );
    const split = bytes.indexOf(0xf0) + 1;
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(bytes.subarray(0, split));
          controller.enqueue(bytes.subarray(split));
          controller.close();
        },
      }),
      { headers: { "content-type": "text/event-stream" } },
    );
  };

  const subscribe = (event: unknown, result?: Response) => {
    const fetch = jest.fn(async (url: string) => {
      if (url === submitUrl) {
        return jsonResponse({ ...completed, status: "IN_QUEUE" });
      }
      if (url === streamUrl) {
        return event === undefined
          ? new Response("", {
              headers: { "content-type": "text/event-stream" },
            })
          : eventStreamSplitInsideEmoji(event);
      }
      if (url === resultUrl && result) {
        return result;
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const client = createFalClient({ credentials: "test-key", fetch });
    const promise = client.subscribe("fal-ai/test", { mode: "streaming" });
    const fetchedUrls = () => fetch.mock.calls.map(([url]) => url);
    return { promise, fetchedUrls };
  };

  beforeEach(() => {
    (dispatchRequest as jest.Mock).mockImplementation(
      jest.requireActual("./request").dispatchRequest,
    );
  });

  it("returns the result from the final event without a result GET", async () => {
    const { promise, fetchedUrls } = subscribe({
      ...completed,
      response: output,
      response_status: 200,
    });

    await expect(promise).resolves.toEqual({
      data: output,
      requestId: "req_123",
    });
    expect(fetchedUrls()).toEqual([submitUrl, streamUrl]);
  });

  it.each([
    ["the final event has no response", completed],
    ["the stream ends with no event", undefined],
  ])("gets the result when %s", async (_, event) => {
    const { promise, fetchedUrls } = subscribe(event, jsonResponse(output));

    await expect(promise).resolves.toEqual({
      data: output,
      requestId: "req_123",
    });
    expect(fetchedUrls()).toEqual([submitUrl, streamUrl, resultUrl]);
  });

  it("gets the result to throw the same error when the response status is not 2xx", async () => {
    const body = { detail: [{ loc: ["body", "prompt"], msg: "required" }] };
    const { promise, fetchedUrls } = subscribe(
      { ...completed, response: body, response_status: 422 },
      jsonResponse(body, 422),
    );

    await expect(promise).rejects.toMatchObject({
      name: "ValidationError",
      status: 422,
      body,
      requestId: "req_123",
    });
    expect(fetchedUrls()).toEqual([submitUrl, streamUrl, resultUrl]);
  });

  it.each([
    [
      "streamStatus",
      (client: FalClient) =>
        client.queue
          .streamStatus("fal-ai/test", { requestId: "req_123" })
          .then((stream) => stream.done()),
    ],
    [
      "subscribeToStatus",
      (client: FalClient) =>
        client.queue.subscribeToStatus("fal-ai/test", {
          requestId: "req_123",
          mode: "streaming",
        }),
    ],
  ])("does not ask for the result on a direct %s call", async (_, call) => {
    const fetch = jest.fn<Promise<Response>, [string]>(async () =>
      eventStreamSplitInsideEmoji(completed),
    );

    await call(createFalClient({ credentials: "test-key", fetch }));

    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${resultUrl}/status/stream?logs=0`,
    ]);
  });
});
