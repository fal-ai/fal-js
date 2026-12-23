import type { json as remixJson } from "@remix-run/node";
import { createProxy } from "./remix";

const json = ((data: unknown, init?: { status?: number; headers?: Headers }) => ({
  data,
  status: init?.status ?? 200,
  headers: init?.headers ?? new Headers(),
})) as unknown as typeof remixJson;

describe("remix proxy", () => {
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    fetchSpy = jest.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("forwards empty PUT bodies without calling request.json()", async () => {
    const { action } = createProxy({
      json,
      resolveFalAuth: async () => "Key secret",
    });

    const jsonSpy = jest.spyOn(Request.prototype, "json");
    const request = new Request(
      "http://localhost/fal/proxy",
      {
        method: "PUT",
        headers: {
          "x-fal-target-url":
            "https://queue.fal.run/fal-ai/flux/requests/req-id/cancel",
        },
      },
    );

    await action({ request } as never);

    expect(jsonSpy).not.toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://queue.fal.run/fal-ai/flux/requests/req-id/cancel",
      expect.objectContaining({ method: "PUT", body: "" }),
    );
    jsonSpy.mockRestore();
  });

  it("forwards JSON POST bodies from request.text()", async () => {
    const { action } = createProxy({
      json,
      resolveFalAuth: async () => "Key secret",
    });

    const payload = JSON.stringify({ prompt: "hi" });
    const request = new Request("http://localhost/fal/proxy", {
      method: "POST",
      headers: {
        "x-fal-target-url": "https://fal.run/fal-ai/flux",
        "content-type": "application/json",
      },
      body: payload,
    });

    await action({ request } as never);

    expect(fetchSpy).toHaveBeenCalledWith(
      "https://fal.run/fal-ai/flux",
      expect.objectContaining({ method: "POST", body: payload }),
    );
  });
});