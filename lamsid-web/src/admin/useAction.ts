import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { type FieldProblems, serverProblems } from "@/admin/forms";
import { errorMessage } from "@/admin/problems";
import { ApiError } from "@/api/client";
import type { ProblemCode } from "@/api/types";
import { logger } from "@/lib/logger";

/**
 * Runs an admin's write against the API: `busy` while it runs, then the
 * failure in French, and the fields a `validation_failed` names.
 */
export function useAction(
	overrides: Partial<Record<ProblemCode, string>> = {},
) {
	const { t } = useTranslation();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<unknown>(undefined);

	const run = useCallback(
		async <T>(action: () => Promise<T>): Promise<T | undefined> => {
			setBusy(true);
			setError(undefined);
			try {
				return await action();
			} catch (cause) {
				logger.info("admin.action_failed", { reason: String(cause) });
				setError(cause);
				return undefined;
			} finally {
				setBusy(false);
			}
		},
		[],
	);

	const clear = useCallback(() => setError(undefined), []);

	const fieldProblems: FieldProblems =
		error instanceof ApiError && error.is("validation_failed")
			? serverProblems(error.fields)
			: {};

	return {
		busy,
		message:
			error === undefined ? undefined : errorMessage(t, error, overrides),
		fieldProblems,
		run,
		clear,
	};
}
