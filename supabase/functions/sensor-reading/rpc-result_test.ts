import { mapSensorRpcResult } from "./rpc-result.ts";

function assertEqual(
  actual: unknown,
  expected: unknown,
  message: string,
) {
  if (actual !== expected) {
    throw new Error(
      `${message}: expected ${String(expected)}, got ${String(actual)}`,
    );
  }
}

Deno.test("SAVED returns HTTP 200", () => {
  const result = mapSensorRpcResult({
    ok: true,
    code: "SAVED",
    retry_after_seconds: null,
    reading_id: 12,
    read_at: "2026-11-23T12:00:00Z",
  });

  assertEqual(result.status, 200, "HTTP status");
  assertEqual(result.body.saved, true, "Saved flag");
  assertEqual(result.body.reading_id, 12, "Reading ID");
});

Deno.test("RATE_LIMITED returns HTTP 429 and Retry-After", () => {
  const result = mapSensorRpcResult({
    ok: false,
    code: "RATE_LIMITED",
    retry_after_seconds: 25,
    reading_id: null,
    read_at: null,
  });

  assertEqual(result.status, 429, "HTTP status");
  assertEqual(result.headers["Retry-After"], "25", "Retry-After header");
  assertEqual(result.body.code, "RATE_LIMITED", "Response code");
});

Deno.test("OWNER_INACTIVE returns HTTP 403", () => {
  const result = mapSensorRpcResult({
    ok: false,
    code: "OWNER_INACTIVE",
    retry_after_seconds: null,
    reading_id: null,
    read_at: null,
  });

  assertEqual(result.status, 403, "HTTP status");
  assertEqual(result.body.code, "OWNER_INACTIVE", "Response code");
});

Deno.test("FIELD_NOT_FOUND returns HTTP 400", () => {
  const result = mapSensorRpcResult({
    ok: false,
    code: "FIELD_NOT_FOUND",
    retry_after_seconds: null,
    reading_id: null,
    read_at: null,
  });

  assertEqual(result.status, 400, "HTTP status");
});

Deno.test("Unknown database result returns HTTP 500", () => {
  const result = mapSensorRpcResult({
    ok: false,
    code: "UNKNOWN",
    retry_after_seconds: null,
    reading_id: null,
    read_at: null,
  });

  assertEqual(result.status, 500, "HTTP status");
});
