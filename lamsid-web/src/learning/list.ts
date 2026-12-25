import type { Choice } from "@/api/types";

const ARTICLES = new Set(
	"le la les l un une des du de d au aux a en".split(" "),
);

/** A wording without what a learner may write differently: case, accents, punctuation, articles. */
function normalize(text: string): string {
	const words = text
		.toLowerCase()
		.normalize("NFD")
		.replace(/[\p{M}ʿʾ]/gu, "")
		.replace(/œ/g, "oe")
		.split(/[^\p{L}\p{N}]+/u)
		.filter(Boolean);
	const kept = words.filter((word) => !ARTICLES.has(word));
	return (kept.length > 0 ? kept : words).join(" ");
}

/** How many letters may be wrong: none in a short word, where one makes another word. */
function tolerance(length: number): number {
	if (length < 4) {
		return 0;
	}
	return length < 8 ? 1 : 2;
}

/** The number of letters to add, remove or replace to turn `a` into `b`. */
function distance(a: string, b: string): number {
	let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const row = [i];
		for (let j = 1; j <= b.length; j++) {
			row.push(
				Math.min(
					(previous[j] ?? 0) + 1,
					(row[j - 1] ?? 0) + 1,
					(previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
				),
			);
		}
		previous = row;
	}
	return previous[b.length] ?? 0;
}

/** The expected answer a text comes closest to, if it is close enough. */
function closest(
	typed: string,
	expected: readonly Choice[],
): Choice | undefined {
	const text = normalize(typed);
	if (text === "") {
		return undefined;
	}
	let best: Choice | undefined;
	let bestDistance = Number.POSITIVE_INFINITY;
	for (const choice of expected) {
		for (const wording of [choice.text ?? "", ...choice.accepted]) {
			const target = normalize(wording);
			const gap = distance(text, target);
			if (gap <= tolerance(target.length) && gap < bestDistance) {
				best = choice;
				bestDistance = gap;
			}
		}
	}
	return best;
}

export interface ListResult {
	/** Whether each typed text is an expected answer, typed for the first time. */
	found: boolean[];
	/** The expected answers no text gave. */
	missing: Choice[];
}

/** Checks the texts typed for a `list` question, in any order. */
export function checkList(
	typed: readonly string[],
	expected: readonly Choice[],
): ListResult {
	const given = new Set<Choice>();
	const found = typed.map((text) => {
		const choice = closest(text, expected);
		if (!choice || given.has(choice)) {
			return false;
		}
		given.add(choice);
		return true;
	});
	return { found, missing: expected.filter((choice) => !given.has(choice)) };
}
