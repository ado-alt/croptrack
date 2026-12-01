import {
  type AccountLifecycleSnapshot,
  type LifecycleAction,
  planFarmerAccountStatus,
} from "./lifecycle-plan.ts";

function assertActions(
  actual: LifecycleAction[],
  expected: LifecycleAction[],
  message: string,
) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `${message}\nExpected: ${JSON.stringify(expected)}\nActual: ${
        JSON.stringify(actual)
      }`,
    );
  }
}

function assertThrows(
  operation: () => unknown,
  message: string,
) {
  let threw = false;

  try {
    operation();
  } catch {
    threw = true;
  }

  if (!threw) {
    throw new Error(message);
  }
}

const active: AccountLifecycleSnapshot = {
  is_active: true,
  auth_access_state: "active",
};

const inactive: AccountLifecycleSnapshot = {
  is_active: false,
  auth_access_state: "banned",
};

Deno.test("Active account requires no operation when kept active", () => {
  assertActions(
    planFarmerAccountStatus(active, true),
    [],
    "Active account should not need changes",
  );
});

Deno.test("Inactive banned account requires no operation when kept inactive", () => {
  assertActions(
    planFarmerAccountStatus(inactive, false),
    [],
    "Inactive account should not need changes",
  );
});

Deno.test("Deactivation performs database update, Auth ban, and finalization", () => {
  assertActions(
    planFarmerAccountStatus(active, false),
    ["set_inactive", "ban_auth", "finalize_banned"],
    "Deactivation sequence is incorrect",
  );
});

Deno.test("Reactivation performs database update, Auth unban, and finalization", () => {
  assertActions(
    planFarmerAccountStatus(inactive, true),
    ["set_active", "unban_auth", "finalize_active"],
    "Reactivation sequence is incorrect",
  );
});

Deno.test("Pending ban can be safely retried", () => {
  assertActions(
    planFarmerAccountStatus(
      {
        is_active: false,
        auth_access_state: "pending_ban",
      },
      false,
    ),
    ["ban_auth", "finalize_banned"],
    "Pending ban recovery sequence is incorrect",
  );
});

Deno.test("Pending ban is completed before a reactivation request", () => {
  assertActions(
    planFarmerAccountStatus(
      {
        is_active: false,
        auth_access_state: "pending_ban",
      },
      true,
    ),
    [
      "ban_auth",
      "finalize_banned",
      "set_active",
      "unban_auth",
      "finalize_active",
    ],
    "Pending ban must finish before reactivation",
  );
});

Deno.test("Pending unban can be safely retried", () => {
  assertActions(
    planFarmerAccountStatus(
      {
        is_active: true,
        auth_access_state: "pending_unban",
      },
      true,
    ),
    ["unban_auth", "finalize_active"],
    "Pending unban recovery sequence is incorrect",
  );
});

Deno.test("Pending unban is completed before a deactivation request", () => {
  assertActions(
    planFarmerAccountStatus(
      {
        is_active: true,
        auth_access_state: "pending_unban",
      },
      false,
    ),
    [
      "unban_auth",
      "finalize_active",
      "set_inactive",
      "ban_auth",
      "finalize_banned",
    ],
    "Pending unban must finish before deactivation",
  );
});

Deno.test("Inconsistent active and banned states fail closed", () => {
  assertThrows(
    () =>
      planFarmerAccountStatus(
        {
          is_active: true,
          auth_access_state: "banned",
        },
        true,
      ),
    "Inconsistent account state should be rejected",
  );
});

Deno.test("Inconsistent inactive and active states fail closed", () => {
  assertThrows(
    () =>
      planFarmerAccountStatus(
        {
          is_active: false,
          auth_access_state: "active",
        },
        false,
      ),
    "Inconsistent account state should be rejected",
  );
});
