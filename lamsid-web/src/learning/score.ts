import type { Choice } from "@/api/types";

export const PASS_PERCENT = 80;

/** Whether `score` correct answers out of `questionCount` reach 80 %. */
export function isPassing(score: number, questionCount: number): boolean {
	return score * 100 >= questionCount * PASS_PERCENT;
}

export function percent(score: number, questionCount: number): number {
	return questionCount === 0 ? 0 : Math.floor((score * 100) / questionCount);
}

/** The number of answers that picked the correct choice. */
export function scoreAnswers(answers: readonly (Choice | undefined)[]): number {
	return answers.filter((choice) => choice?.correct === true).length;
}
