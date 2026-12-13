import { describe, expect, it } from "vitest";
import type { Choice } from "@/api/types";
import { isPassing, percent, scoreAnswers } from "@/learning/score";
import { prepareQuiz, shuffle } from "@/learning/shuffle";
import { alphabetCourse } from "@/test/fixtures";

/** A deterministic generator, so that two calls with one seed shuffle alike. */
function seeded(seed: number): () => number {
	let state = seed;
	return () => {
		state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
		return state / 2_147_483_648;
	};
}

describe("shuffle", () => {
	it("keeps every item once", () => {
		const items = [1, 2, 3, 4, 5, 6, 7, 8];
		expect([...shuffle(items, seeded(3))].sort()).toEqual(items);
	});

	it("leaves its input untouched", () => {
		const items = [1, 2, 3];
		shuffle(items, seeded(1));
		expect(items).toEqual([1, 2, 3]);
	});

	it("reaches every order", () => {
		const random = seeded(42);
		const orders = new Set<string>();
		for (let i = 0; i < 200; i++) {
			orders.add(shuffle(["a", "b", "c"], random).join(""));
		}
		expect(orders.size).toBe(6);
	});
});

describe("quiz preparation", () => {
	const questions = alphabetCourse().sections[0]?.questions ?? [];

	it("shuffles the questions and each one's choices, keeping them all", () => {
		const quiz = prepareQuiz(questions, seeded(7));
		expect(quiz.map((q) => q.id).sort()).toEqual(
			questions.map((q) => q.id).sort(),
		);
		for (const prepared of quiz) {
			const original = questions.find((q) => q.id === prepared.id);
			expect(prepared.choices).toHaveLength(original?.choices.length ?? -1);
			expect(prepared.choices).toEqual(
				expect.arrayContaining(original?.choices ?? []),
			);
		}
	});

	it("draws another order for another attempt", () => {
		const random = seeded(11);
		const first = prepareQuiz(questions, random).map((q) => q.id);
		const orders = new Set([first.join()]);
		for (let i = 0; i < 20; i++) {
			orders.add(
				prepareQuiz(questions, random)
					.map((q) => q.id)
					.join(),
			);
		}
		expect(orders.size).toBeGreaterThan(1);
	});
});

describe("scoring", () => {
	const right: Choice = { text: "oui", correct: true };
	const wrong: Choice = { text: "non", correct: false };

	it("counts the correct choices", () => {
		expect(scoreAnswers([right, wrong, right, undefined])).toBe(2);
	});

	it("passes at 80 % and above", () => {
		expect(isPassing(4, 5)).toBe(true);
		expect(isPassing(3, 5)).toBe(false);
		expect(isPassing(8, 10)).toBe(true);
		expect(isPassing(7, 9)).toBe(false);
		expect(isPassing(6, 6)).toBe(true);
	});

	it("rounds the percentage down", () => {
		expect(percent(2, 3)).toBe(66);
		expect(percent(7, 8)).toBe(87);
	});
});
