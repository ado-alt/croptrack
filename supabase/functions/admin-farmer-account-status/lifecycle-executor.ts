import type { LifecycleAction } from "./lifecycle-plan.ts";

export type LifecycleHandlers = {
  [Action in LifecycleAction]: () => Promise<void>;
};

export interface LifecycleExecutionResult {
  ok: boolean;
  completedActions: LifecycleAction[];
  failedAction?: LifecycleAction;
  error?: unknown;
}

/**
 * Executes lifecycle actions sequentially.
 *
 * If an action fails:
 * - Stop immediately.
 * - Preserve the list of completed actions.
 * - Identify the failed action.
 * - Leave database pending states available for retry.
 *
 * This executor does not automatically roll back successful actions.
 */
export async function executeLifecycleActions(
  actions: readonly LifecycleAction[],
  handlers: LifecycleHandlers,
): Promise<LifecycleExecutionResult> {
  const completedActions: LifecycleAction[] = [];

  for (const action of actions) {
    try {
      await handlers[action]();

      completedActions.push(action);
    } catch (error) {
      return {
        ok: false,
        completedActions,
        failedAction: action,
        error,
      };
    }
  }

  return {
    ok: true,
    completedActions,
  };
}
