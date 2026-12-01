import { withSupabase } from "@supabase/server";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function jsonError(message: string, status: number): Response {
  return Response.json(
    {
      ok: false,
      error: message,
    },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}

Deno.serve(
  withSupabase({ auth: "user" }, async (req, ctx) => {
    if (req.method !== "POST") {
      return jsonError("POST method required.", 405);
    }

    try {
      // The wrapper verifies the caller's Supabase session JWT.
      const adminId = ctx.userClaims?.id;

      if (
        typeof adminId !== "string" ||
        !UUID_PATTERN.test(adminId)
      ) {
        return jsonError(
          "A valid signed-in account is required.",
          401,
        );
      }

      // Verify the caller's role using their authenticated client.
      const {
        data: adminProfile,
        error: adminError,
      } = await ctx.supabase
        .from("profiles")
        .select("id, role")
        .eq("id", adminId)
        .maybeSingle();

      if (adminError) {
        console.error(
          "Admin profile lookup failed:",
          adminError.message,
        );

        return jsonError(
          "Unable to verify admin permissions.",
          403,
        );
      }

      if (
        !adminProfile ||
        adminProfile.role !== "admin"
      ) {
        return jsonError(
          "Only admin accounts can delete farmer accounts.",
          403,
        );
      }

      // Validate the request body.
      const requestBody: unknown = await req.json();

      if (
        typeof requestBody !== "object" ||
        requestBody === null ||
        Array.isArray(requestBody)
      ) {
        return jsonError("Invalid request body.", 400);
      }

      const farmerId = (
        requestBody as { farmerId?: unknown }
      ).farmerId;

      if (
        typeof farmerId !== "string" ||
        !UUID_PATTERN.test(farmerId)
      ) {
        return jsonError(
          "A valid farmer account ID is required.",
          400,
        );
      }

      if (farmerId === adminId) {
        return jsonError(
          "You cannot delete your own account.",
          403,
        );
      }

      // Verify the target account.
      const {
        data: farmerProfile,
        error: farmerError,
      } = await ctx.supabase
        .from("profiles")
        .select("id, role")
        .eq("id", farmerId)
        .maybeSingle();

      if (farmerError) {
        console.error(
          "Target profile lookup failed:",
          farmerError.message,
        );

        return jsonError(
          "Unable to verify the selected account.",
          500,
        );
      }

      if (!farmerProfile) {
        return jsonError(
          "The selected farmer account was not found.",
          404,
        );
      }

      if (farmerProfile.role !== "farmer") {
        return jsonError(
          "Only farmer accounts can be deleted here.",
          403,
        );
      }

      // Perform the Auth deletion on the server only.
      const {
        error: deleteError,
      } = await ctx.supabaseAdmin.auth.admin.deleteUser(
        farmerId,
        false,
      );

      if (deleteError) {
        console.error(
          "Auth user deletion failed:",
          deleteError.message,
        );

        return jsonError(
          "Supabase could not delete this farmer account.",
          500,
        );
      }

      // Database foreign keys handle related records:
      //
      // profiles.id -> auth.users.id ON DELETE CASCADE
      // fields.user_id -> profiles.id ON DELETE SET NULL
      //
      // Field-linked crops, readings, and inputs remain attached to fields.

      return Response.json(
        {
          ok: true,
          deletedUserId: farmerId,
          message:
            "Farmer account deleted. Their fields are now unassigned.",
        },
        {
          status: 200,
          headers: {
            "Cache-Control": "no-store",
          },
        },
      );

    } catch (error) {
      console.error(
        "Admin delete farmer request failed:",
        error instanceof Error
          ? error.message
          : "Unknown error",
      );

      return jsonError(
        "Invalid request or account deletion failed.",
        400,
      );
    }
  }),
);