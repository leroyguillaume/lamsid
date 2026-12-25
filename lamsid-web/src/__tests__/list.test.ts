import { describe, expect, it } from "vitest";
import type { Choice } from "@/api/types";
import { checkList } from "@/learning/list";

function answer(text: string, ...accepted: string[]): Choice {
	return { text, accepted, correct: true, elementId: null, audio: null };
}

const pillars = [
	answer("Accomplir la prière", "prière", "salat"),
	answer("Verser l'aumône obligatoire", "aumône", "zakat"),
	answer("Jeûner le mois de ramadan", "jeûne", "ramadan"),
];

describe("typed list", () => {
	it("takes the answers in any order", () => {
		const result = checkList(["ramadan", "salat", "zakat"], pillars);

		expect(result).toEqual({ found: [true, true, true], missing: [] });
	});

	it.each([
		["case and accents", "PRIERE"],
		["an article", "la prière"],
		["a typo", "priére"],
		["a missing letter", "prère"],
		["the full wording", "accomplir la priere"],
	])("forgives %s", (_, typed) => {
		const result = checkList([typed], pillars);

		expect(result.found).toEqual([true]);
	});

	it("counts an answer given twice only once", () => {
		const result = checkList(["prière", "salat", "zakat"], pillars);

		expect(result.found).toEqual([true, false, true]);
		expect(result.missing).toEqual([pillars[2]]);
	});

	it("refuses an empty text and a wrong answer", () => {
		const result = checkList([" ", "le voyage"], pillars);

		expect(result.found).toEqual([false, false]);
	});

	it("forgives no typo in a short word", () => {
		const result = checkList(["asu"], [answer("Asr"), answer("Isha")]);

		expect(result.found).toEqual([false]);
	});
});
