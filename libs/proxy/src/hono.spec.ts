import { Hono } from "hono";
import { createRouteHandler } from "./hono";

const TARGET = "https://queue.fal.run/fal-ai/flux/requests/abc/cancel";

describe("hono proxy handler", () => {
  let fetchSpy: jest.SpyInstance;
  let app: Hono;

  beforeEach(() => {
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
    fetchSpy = jest.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response('{"ok":true}', {
        status: 200,
        headers: {
          "content-type": "application/json",
          "x-fal-request-id": "req-1",
        },
      }),
    );
    app = new Hono();
    app.all(
      "/api/fal/proxy",
      createRouteHandler({ resolveFalAuth: async () => "Key secret" }),
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const send = (init: RequestInit & { headers?: Record<string, string> }) =>
    app.request("/api/fal/proxy", {
      ...init,
      headers: { "x-fal-target-url": TARGET, ...init.headers },
    });

  const upstream = () => {
    const [url, init] = fetchSpy.mock.calls[0];
    return { url, init: init as RequestInit };
  };

  it("forwards x-fal-* request headers and drops the others", async () => {
    const res = await send({
      method: "POST",
      body: "{}",
      headers: {
        "x-fal-queue-priority": "low",
        "x-fal-tags": "a,b",
        "x-custom": "nope",
        cookie: "session=1",
      },
    });
    expect(res.status).toBe(200);
    const headers = upstream().init.headers as Record<string, string>;
    expect(headers["x-fal-queue-priority"]).toBe("low");
    expect(headers["x-fal-tags"]).toBe("a,b");
    expect(headers["x-custom"]).toBeUndefined();
    expect(headers["cookie"]).toBeUndefined();
    expect(headers["authorization"]).toBe("Key secret");
  });

  it("accepts a PUT without a body, as queue cancel sends", async () => {
    const res = await send({ method: "PUT" });
    expect(res.status).toBe(200);
    expect(upstream().init.method).toBe("PUT");
    expect(upstream().init.body ?? undefined).toBeFalsy();
  });

  it("forwards a JSON body unchanged", async () => {
    const body = JSON.stringify({ prompt: "a cat", seed: 1 });
    const res = await send({ method: "POST", body });
    expect(res.status).toBe(200);
    expect(upstream().init.body).toBe(body);
  });

  it("does not send a body on GET", async () => {
    await send({ method: "GET" });
    expect(upstream().init.body).toBeUndefined();
  });

  it("returns upstream content-type and x-fal-* response headers", async () => {
    const res = await send({ method: "PUT" });
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("x-fal-request-id")).toBe("req-1");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: true });
  });
});
