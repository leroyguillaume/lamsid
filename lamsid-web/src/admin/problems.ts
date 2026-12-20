import type { TFunction } from "i18next";
import type { FieldProblem } from "@/admin/forms";
import { ApiError, OfflineError } from "@/api/client";
import type { ProblemCode } from "@/api/types";
import { fr } from "@/i18n/fr";

// Typed against the contract, so that a problem code it adds fails the
// type check until the catalog words it.
const MESSAGES: Record<ProblemCode, string> = fr.problems;

function isProblemCode(code: string | undefined): code is ProblemCode {
	return code !== undefined && Object.hasOwn(MESSAGES, code);
}

/**
 * What to tell an admin about a failed call: the problem's code in French,
 * unless the screen has a more precise sentence for it in `overrides`.
 */
export function errorMessage(
	t: TFunction,
	error: unknown,
	overrides: Partial<Record<ProblemCode, string>> = {},
): string {
	if (error instanceof OfflineError) {
		return t("errors.offline");
	}
	if (error instanceof ApiError && isProblemCode(error.code)) {
		return overrides[error.code] ?? t(`problems.${error.code}`);
	}
	return t("errors.server");
}

export function problemText(t: TFunction, problem: FieldProblem): string {
	switch (problem.rule) {
		case "tooLong":
			return t("admin.validation.tooLong", { max: problem.max });
		case "range":
			return t("admin.validation.range", {
				min: problem.min,
				max: problem.max,
			});
		default:
			return t(`admin.validation.${problem.rule}`);
	}
}
