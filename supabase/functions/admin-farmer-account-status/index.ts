import "@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "@supabase/server";

import {
  type AccountStatusRpcResult,
  type FinalizeAuthStateRpcResult,
  type LifecycleDependencies,
  runFarmerLifecycle,
} from "./lifecycle-service.ts";

import type {
  AccountLifecycleSnapshot,
  AuthAccessState,
} from "./lifecycle-plan.ts";

import type { LifecycleAction } from "./lifecycle-plan.ts";

const BAN_DURATION = "876000h";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const VALID_AUTH_STATES: AuthAccessState[] = [
  "active",
  "banned",
  "pending_ban",
  "pending_unban",
];

function jsonResponse(
  body: Record<string, unknown>,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

function isRecord(
  value: unknown,
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function isAuthAccessState(
  value: unknown,
): value is AuthAccessState {
  return (
    typeof value === "string" &&
    VALID_AUTH_STATES.includes(value as AuthAccessState)
  );
}

/**
 * Postgres TABLE-returning RPCs normally return an array.
 * Require exactly one result row to avoid silently processing
 * an unexpected database response.
 */
function getRpcRow<T>(
  data: unknown,
  functionName: string,
): T {
  const rows = Array.isArray(data)
    ? data
    : data === null || data === undefined
    ? []
    : [data];

  if (rows.length !== 1 || !isRecord(rows[0])) {
    throw new Error(
      `${functionName} returned an unexpected result.`,
    );
  }

  return rows[0] as T;
}

function getFailureDetails(action?: LifecycleAction): {
  code: string;
  status: number;
} {
  switch (action) {
    case "ban_auth":
      return {
        code: "AUTH_BAN_FAILED",
        status: 502,
      };

    case "unban_auth":
      return {
        code: "AUTH_UNBAN_FAILED",
        status: 502,
      };

    case "finalize_banned":
    case "finalize_active":
      return {
        code: "AUTH_STATE_FINALIZATION_FAILED",
        status: 503,
      };

    case "set_inactive":
    case "set_active":
      return {
        code: "ACCOUNT_STATUS_UPDATE_FAILED",
        status: 409,
      };

    default:
      return {
        code: "LIFECYCLE_OPERATION_FAILED",
        status: 500,
      };
  }
}

export default {
  fetch: withSupabase(
    { auth: "user" },
    async (req, ctx): Promise<Response> => {
      // Only POST requests may change account status.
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

      // Require a verified Supabase user identity.
      const actorId = ctx.userClaims?.id;

      if (
        typeof actorId !== "string" ||
        !UUID_PATTERN.test(actorId)
      ) {
        return jsonResponse(
          {
            ok: false,
            code: "UNAUTHORIZED",
            error: "Authenticated user identity is unavailable.",
          },
          401,
        );
      }

      // Parse the request body.
      let body: unknown;

      try {
        body = await req.json();
      } catch {
        return jsonResponse(
          {
            ok: false,
            code: "INVALID_JSON",
            error: "Request body must contain valid JSON.",
          },
          400,
        );
      }

      if (!isRecord(body)) {
        return jsonResponse(
          {
            ok: false,
            code: "INVALID_REQUEST",
            error: "Invalid request body.",
          },
          400,
        );
      }

      const farmerId = body.farmer_id;
      const desiredActive = body.is_active;

      if (
        typeof farmerId !== "string" ||
        !UUID_PATTERN.test(farmerId) ||
        typeof desiredActive !== "boolean"
      ) {
        return jsonResponse(
          {
            ok: false,
            code: "INVALID_REQUEST",
            error: "A valid farmer_id and boolean is_active are required.",
          },
          400,
        );
      }

      // Prevent self-deactivation or self-reactivation.
      if (farmerId === actorId) {
        return jsonResponse(
          {
            ok: false,
            code: "SELF_ACCOUNT_ACTION_NOT_ALLOWED",
            error: "You cannot change your own account status.",
          },
          403,
        );
      }

      try {
        // Verify the caller against their actual database profile.
        // The client is user-scoped and respects RLS.
        const {
          data: actorProfile,
          error: actorError,
        } = await ctx.supabase
          .from("profiles")
          .select(
            "id, role, is_active, auth_access_state",
          )
          .eq("id", actorId)
          .maybeSingle();

        if (actorError) {
          console.error(
            "Admin profile verification failed:",
            actorError.message,
          );

          return jsonResponse(
            {
              ok: false,
              code: "ADMIN_VERIFICATION_FAILED",
              error: "Unable to verify Admin permissions.",
            },
            500,
          );
        }

        if (
          !actorProfile ||
          actorProfile.role !== "admin" ||
          actorProfile.is_active !== true ||
          actorProfile.auth_access_state !== "active"
        ) {
          return jsonResponse(
            {
              ok: false,
              code: "ADMIN_REQUIRED",
              error: "An active Admin account is required.",
            },
            403,
          );
        }

        // Read the target Farmer using the server-side Admin client.
        const {
          data: farmerProfile,
          error: farmerError,
        } = await ctx.supabaseAdmin
          .from("profiles")
          .select(
            "id, role, is_active, auth_access_state",
          )
          .eq("id", farmerId)
          .maybeSingle();

        if (farmerError) {
          console.error(
            "Farmer profile lookup failed:",
            farmerError.message,
          );

          return jsonResponse(
            {
              ok: false,
              code: "FARMER_LOOKUP_FAILED",
              error: "Unable to retrieve Farmer account.",
            },
            500,
          );
        }

        if (!farmerProfile) {
          return jsonResponse(
            {
              ok: false,
              code: "FARMER_NOT_FOUND",
              error: "Farmer account was not found.",
            },
            404,
          );
        }

        // Admins and other account types cannot be targeted.
        if (farmerProfile.role !== "farmer") {
          return jsonResponse(
            {
              ok: false,
              code: "TARGET_NOT_FARMER",
              error: "Only Farmer accounts can be changed.",
            },
            403,
          );
        }

        if (
          typeof farmerProfile.is_active !== "boolean" ||
          !isAuthAccessState(
            farmerProfile.auth_access_state,
          )
        ) {
          return jsonResponse(
            {
              ok: false,
              code: "INVALID_ACCOUNT_STATE",
              error: "Farmer account status is inconsistent.",
            },
            409,
          );
        }

        const snapshot: AccountLifecycleSnapshot = {
          is_active: farmerProfile.is_active,
          auth_access_state: farmerProfile.auth_access_state,
        };

        // Connect the tested lifecycle service to real operations.
        const dependencies: LifecycleDependencies = {getAccountSnapshot: async () => {
  const {
    data: latestProfile,
    error: latestProfileError,
  } = await ctx.supabaseAdmin
    .from("profiles")
    .select("id, role, is_active, auth_access_state")
    .eq("id", farmerId)
    .maybeSingle();

  if (latestProfileError) {
    throw new Error(
      `Latest Farmer profile lookup failed: ${latestProfileError.message}`,
    );
  }

  if (!latestProfile || latestProfile.role !== "farmer") {
    throw new Error("FARMER_NOT_FOUND_OR_INVALID_ROLE");
  }

  if (
    typeof latestProfile.is_active !== "boolean" ||
    !isAuthAccessState(latestProfile.auth_access_state)
  ) {
    throw new Error("INVALID_ACCOUNT_STATE");
  }

  return {
    is_active: latestProfile.is_active,
    auth_access_state: latestProfile.auth_access_state,
  };
},
          setAccountStatus: async (active) => {
            const { data, error } = await ctx.supabaseAdmin.rpc(
              "set_farmer_account_status",
              {
                p_farmer_id: farmerId,
                p_actor_id: actorId,
                p_is_active: active,
              },
            );

            if (error) {
              throw new Error(
                `Account status RPC failed: ${error.message}`,
              );
            }

            return getRpcRow<AccountStatusRpcResult>(
              data,
              "set_farmer_account_status",
            );
          },

          updateAuthBan: async (banned) => {
            // Actual Supabase Auth ban/unban operation.
            const { error } = await ctx.supabaseAdmin
              .auth.admin.updateUserById(
                farmerId,
                {
                  ban_duration: banned ? BAN_DURATION : "none",
                },
              );

            if (error) {
              throw new Error(
                `Supabase Auth update failed: ${error.message}`,
              );
            }
          },

          finalizeAuthState: async (
            expectedActive,
            newState,
          ) => {
            const { data, error } = await ctx.supabaseAdmin.rpc(
              "set_farmer_auth_access_state",
              {
                p_farmer_id: farmerId,
                p_actor_id: actorId,
                p_expected_is_active: expectedActive,
                p_new_auth_access_state: newState,
              },
            );

            if (error) {
              throw new Error(
                `Auth state finalization RPC failed: ${error.message}`,
              );
            }

            return getRpcRow<FinalizeAuthStateRpcResult>(
              data,
              "set_farmer_auth_access_state",
            );
          },
        };

        // Execute the lifecycle plan.
        let result;

        try {
          result = await runFarmerLifecycle(
            snapshot,
            desiredActive,
            dependencies,
          );
        } catch (error) {
          const message = error instanceof Error
            ? error.message
            : "Unknown lifecycle planning error.";

          console.error(
            "Lifecycle planning failed:",
            message,
          );

          return jsonResponse(
            {
              ok: false,
              code: "INCONSISTENT_ACCOUNT_STATE",
              error: "The account state cannot be safely changed.",
            },
            409,
          );
        }

        // Preserve pending states when an operation fails.
        if (!result.ok) {
          const failure = getFailureDetails(
            result.failedAction,
          );

          console.error(
            "Farmer lifecycle operation failed:",
            result.failedAction,
            result.error instanceof Error
              ? result.error.message
              : "Unknown error",
          );

          return jsonResponse(
            {
              ok: false,
              code: failure.code,
              farmer_id: farmerId,
              requested_is_active: desiredActive,
              failed_action: result.failedAction ?? null,
              completed_actions: result.completedActions,
              retryable: true,
              message:
                "The operation did not finish. The pending database state is preserved where applicable. Retry after checking the account status.",
            },
            failure.status,
          );
        }

        // Every action completed, or no change was necessary.
        return jsonResponse({
          ok: true,
          code: result.completedActions.length === 0 ? "NO_CHANGE" : "UPDATED",
          farmer_id: farmerId,
          is_active: desiredActive,
          auth_access_state: desiredActive ? "active" : "banned",
          completed_actions: result.completedActions,
          message: desiredActive
            ? "Farmer account reactivated successfully."
            : "Farmer account deactivated successfully.",
        });
      } catch (error) {
        console.error(
          "Admin Farmer account status error:",
          error instanceof Error ? error.message : "Unknown error",
        );

        return jsonResponse(
          {
            ok: false,
            code: "INTERNAL_ERROR",
            error: "Unable to complete the account status operation.",
          },
          500,
        );
      }
    },
  ),
};
