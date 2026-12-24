import { ApiError, ValidationError, defaultResponseHandler } from "./response";

describe("defaultResponseHandler", () => {
  it("throws ApiError when an error JSON response body is null", async () => {
    const response = new Response("null", {
      status: 500,
      statusText: "Internal Server Error",
      headers: {
        "Content-Type": "application/json",
        "x-fal-request-id": "req-null",
      },
    });

    const error = (await defaultResponseHandler(response).catch(
      (e) => e,
    )) as ApiError<unknown>;

    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(500);
    expect(error.message).toBe("Internal Server Error");
    expect(error.body).toBeNull();
    expect(error.requestId).toBe("req-null");
  });

  it("throws ValidationError with empty fieldErrors when a 422 JSON body is null", async () => {
    const response = new Response("null", {
      status: 422,
      statusText: "Unprocessable Entity",
      headers: {
        "Content-Type": "application/json",
      },
    });

    const error = (await defaultResponseHandler(response).catch(
      (e) => e,
    )) as ValidationError;

    expect(error).toBeInstanceOf(ValidationError);
    expect(error.status).toBe(422);
    expect(error.message).toBe("Unprocessable Entity");
    expect(error.fieldErrors).toEqual([]);
  });

  it("returns empty fieldErrors when ValidationError is constructed without body", () => {
    const error = new ValidationError({
      message: "Invalid request",
      status: 422,
    });

    expect(error.fieldErrors).toEqual([]);
  });

  it("preserves message and detail for standard JSON error responses", async () => {
    const response = new Response(
      JSON.stringify({
        message: "Bad input",
        detail: [
          {
            loc: ["body", "prompt"],
            msg: "field required",
            type: "value_error.missing",
          },
        ],
      }),
      {
        status: 422,
        statusText: "Unprocessable Entity",
        headers: {
          "Content-Type": "application/json",
        },
      },
    );

    const error = (await defaultResponseHandler(response).catch(
      (e) => e,
    )) as ValidationError;

    expect(error).toBeInstanceOf(ValidationError);
    expect(error.message).toBe("Bad input");
    expect(error.fieldErrors).toEqual([
      {
        loc: ["body", "prompt"],
        msg: "field required",
        type: "value_error.missing",
      },
    ]);
  });
});
