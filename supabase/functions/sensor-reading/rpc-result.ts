export interface SensorRpcRow {
  ok: boolean;
  code: string;
  retry_after_seconds: number | null;
  reading_id: number | string | null;
  read_at: string | null;
}

export interface SensorHttpResult {
  status: number;
  body: Record<string, unknown>;
  headers: Record<string, string>;
}

export function mapSensorRpcResult(
  row: SensorRpcRow,
): SensorHttpResult {
  if (row.ok && row.code === "SAVED") {
    return {
      status: 200,
      body: {
        ok: true,
        saved: true,
        code: "SAVED",
        reading_id: row.reading_id,
        read_at: row.read_at,
        interval_seconds: 60,
        message: "Reading saved successfully.",
      },
      headers: {},
    };
  }

  if (row.code === "RATE_LIMITED") {
    const retryAfter = Math.max(
      1,
      Math.ceil(row.retry_after_seconds ?? 60),
    );

    return {
      status: 429,
      body: {
        ok: false,
        saved: false,
        code: "RATE_LIMITED",
        error:
          "A reading for this field was already saved within the last 60 seconds.",
        retry_after_seconds: retryAfter,
      },
      headers: {
        "Retry-After": String(retryAfter),
      },
    };
  }

  if (row.code === "OWNER_INACTIVE") {
    return {
      status: 403,
      body: {
        ok: false,
        saved: false,
        code: "OWNER_INACTIVE",
        error: "The Farmer account assigned to this field is inactive.",
      },
      headers: {},
    };
  }

  if (
    row.code === "FIELD_NOT_FOUND" ||
    row.code === "INVALID_READING"
  ) {
    return {
      status: 400,
      body: {
        ok: false,
        saved: false,
        code: row.code,
        error: row.code === "FIELD_NOT_FOUND"
          ? "Unknown field."
          : "Invalid sensor reading.",
      },
      headers: {},
    };
  }

  return {
    status: 500,
    body: {
      ok: false,
      saved: false,
      code: "SENSOR_SAVE_FAILED",
      error: "Unable to save sensor reading.",
    },
    headers: {},
  };
}
