import type { Question } from "@/api/types";

export type Random = () => number;

/** A shuffled copy (Fisher–Yates). */
export function shuffle<T>(
	items: readonly T[],
	random: Random = Math.random,
): T[] {
	const copy = [...items];
	for (let i = copy.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1));
		const a = copy[i] as T;
		copy[i] = copy[j] as T;
		copy[j] = a;
	}
	return copy;
}

/** The most questions a daily quiz asks. */
export const DAILY_QUIZ_SIZE = 35;

/** The questions of a daily quiz, drawn at random. */
export function drawDailyQuiz(
	questions: readonly Question[],
	random: Random = Math.random,
): Question[] {
	return shuffle(questions, random).slice(0, DAILY_QUIZ_SIZE);
}

/** The quiz of one attempt: its questions shuffled, and each one's choices. */
export function prepareQuiz(
	questions: readonly Question[],
	random: Random = Math.random,
): Question[] {
	return shuffle(questions, random).map((question) => ({
		...question,
		choices: shuffle(question.choices, random),
	}));
}
