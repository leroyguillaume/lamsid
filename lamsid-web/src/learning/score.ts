import type { Choice } from "@/api/types";

/** What scoring needs of an answer: a choice, or the outcome of a typed list. */
export type Answer = Pick<Choice, "correct">;

export const PASS_PERCENT = 80;

/** Whether `score` correct answers out of `questionCount` reach 80 %. */
export function isPassing(score: number, questionCount: number): boolean {
	return score * 100 >= questionCount * PASS_PERCENT;
}

export function percent(score: number, questionCount: number): number {
	return questionCount === 0 ? 0 : Math.floor((score * 100) / questionCount);
}

/** The number of correct answers. */
export function scoreAnswers(answers: readonly (Answer | undefined)[]): number {
	return answers.filter((answer) => answer?.correct === true).length;
}
