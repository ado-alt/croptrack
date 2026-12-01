
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: CORS_HEADERS,
  });
}

Deno.serve((req: Request) => {
  // Handle browser preflight requests.
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      status: 200,
      headers: CORS_HEADERS,
    });
  }

  // Reject unsupported HTTP methods.
  if (req.method !== "POST") {
    return jsonResponse(
      {
        ok: false,
        code: "METHOD_NOT_ALLOWED",
        error: "POST method required.",
      },
      405,
    );
  }

  // Permanent deletion is disabled.
  // This endpoint intentionally performs no database
  // or Supabase Auth operations.
  return jsonResponse(
    {
      ok: false,
      code: "PERMANENT_DELETION_DISABLED",
      error:
        "Permanent farmer-account deletion is disabled. Use the account deactivation workflow instead.",
    },
    410,
  );
});
