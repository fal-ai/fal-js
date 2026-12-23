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

describe("client.subscribe", () => {
  const dispatch = dispatchRequest as jest.Mock;

  beforeEach(() => {
    dispatch.mockReset().mockResolvedValueOnce({ request_id: "req_123" });
  });

  it("rejects invalid polling backoff before submitting a job", async () => {
    const onEnqueue = jest.fn();
    await expect(
      createFalClient().subscribe("fal-ai/test", {
        input: { prompt: "hello" },
        pollBackoff: { initial: 0 },
        onEnqueue,
      }),
    ).rejects.toThrow("pollBackoff requires");

    expect(dispatch).not.toHaveBeenCalled();
    expect(onEnqueue).not.toHaveBeenCalled();
  });

  it("ignores invalid backoff when a fixed interval is set", async () => {
    const result = { requestId: "req_123", data: { value: 42 } };
    dispatch
      .mockResolvedValueOnce({ status: "COMPLETED" })
      .mockResolvedValueOnce(result);

    await expect(
      createFalClient().subscribe("fal-ai/test", {
        pollInterval: 0,
        pollBackoff: { initial: 0 },
      }),
    ).resolves.toEqual(result);
  });
});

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
