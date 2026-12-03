import { validateSensorReading } from "./validation.ts";
import { createClient } from "@supabase/supabase-js";
import { mapSensorRpcResult, type SensorRpcRow } from "./rpc-result.ts";

const SUPABASE_URL =
  Deno.env.get("CROPTRACK_SUPABASE_URL") ??
  Deno.env.get("SUPABASE_URL") ??
  "";

const SUPABASE_SECRET_KEYS =
  Deno.env.get("CROPTRACK_SECRET_KEYS") ??
  Deno.env.get("SUPABASE_SECRET_KEYS") ??
  "";

const SENSOR_KEY = Deno.env.get("SENSOR_KEY") ?? "";

let SUPABASE_SERVICE_ROLE_KEY = "";

try {
  const keys = JSON.parse(SUPABASE_SECRET_KEYS);
  SUPABASE_SERVICE_ROLE_KEY = keys.default ?? "";
} catch {
  console.error("Unable to read Supabase secret keys.");
}

function jsonResponse(
  body: Record<string, unknown>,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function secureCompare(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const left = encoder.encode(a);
  const right = encoder.encode(b);

  if (left.length !== right.length) {
    return false;
  }

  let difference = 0;

  for (let i = 0; i < left.length; i++) {
    difference |= left[i] ^ right[i];
  }

  return difference === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return jsonResponse(
      { ok: false, error: "POST method required." },
      405,
    );
  }

  if (
    !SUPABASE_URL ||
    !SUPABASE_SERVICE_ROLE_KEY ||
    !SENSOR_KEY
  ) {
    console.error("Required Edge Function configuration is missing.");

    return jsonResponse(
      { ok: false, error: "Server configuration error." },
      500,
    );
  }

  try {
    const contentType = req.headers.get("content-type") ?? "";

    let payload: Record<string, unknown>;

    // Accept JSON payloads.
    if (contentType.includes("application/json")) {
      const body: unknown = await req.json();

      if (
        typeof body !== "object" ||
        body === null ||
        Array.isArray(body)
      ) {
        return jsonResponse(
          { ok: false, error: "Invalid request body." },
          400,
        );
      }

      payload = body as Record<string, unknown>;

      // Accept multipart form data and URL-encoded form data.
    } else if (
      contentType.includes("multipart/form-data") ||
      contentType.includes("application/x-www-form-urlencoded")
    ) {
      const formData = await req.formData();
      payload = Object.fromEntries(formData.entries());
    } else {
      return jsonResponse(
        { ok: false, error: "Unsupported content type." },
        400,
      );
    }

    // Verify the shared ESP32 sensor key.
    const submittedKey = String(payload.key ?? "");

    if (!secureCompare(submittedKey, SENSOR_KEY)) {
      return jsonResponse(
        { ok: false, error: "Invalid sensor key." },
        401,
      );
    }

    // Validate field ID and sensor measurements.
    const validation = validateSensorReading(payload);

    if (!validation.ok) {
      return jsonResponse(
        { ok: false, error: validation.error },
        400,
      );
    }

    const {
      fieldId,
      moisture,
      temperature,
      humidity,
      soilPh,
    } = validation;

    // Connect using the service-role key.
    const supabase = createClient(
      SUPABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      },
    );

    // One atomic database operation:
    // - verifies the field
    // - checks the assigned Farmer's active status
    // - enforces the 60-second interval
    // - saves moisture, temperature, humidity, and optional pH
    const { data, error } = await supabase.rpc(
      "record_sensor_reading",
      {
        p_field_id: fieldId,
        p_moisture: moisture,
        p_temperature: temperature,
        p_humidity: humidity,
        p_soil_ph: soilPh,
      },
    );

    if (error) {
      console.error(
        "Sensor reading RPC failed:",
        error.message,
      );

      return jsonResponse(
        {
          ok: false,
          saved: false,
          code: "SENSOR_SAVE_FAILED",
          error: "Unable to save sensor reading.",
        },
        500,
      );
    }

    // The SQL function returns TABLE, so Supabase returns an array.
    const rpcRow = Array.isArray(data) ? data[0] : data;

    if (
      typeof rpcRow !== "object" ||
      rpcRow === null
    ) {
      console.error("Sensor RPC returned an unexpected result.");

      return jsonResponse(
        {
          ok: false,
          saved: false,
          code: "INVALID_RPC_RESPONSE",
          error: "Unable to process sensor reading.",
        },
        500,
      );
    }

    const result = mapSensorRpcResult(
      rpcRow as SensorRpcRow,
    );

    return jsonResponse(
      result.body,
      result.status,
      result.headers,
    );
  } catch (error) {
    console.error(
      "Sensor endpoint error:",
      error instanceof Error ? error.message : "Unknown error",
    );

    return jsonResponse(
      { ok: false, error: "Invalid request." },
      400,
    );
  }
});
