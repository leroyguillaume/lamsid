import { describe, expect, it } from "vitest";
import { sectionStates } from "@/learning/unlock";

const ids = ["s1", "s2", "s3", "s4"];
const unlocked = (passed: string[], already: string[] = []) =>
	sectionStates(ids, new Set(passed), new Set(already)).map((s) => s.unlocked);

describe("section unlocking", () => {
	it("opens the first section only, before any pass", () => {
		expect(unlocked([])).toEqual([true, false, false, false]);
	});

	it("opens the section after a passed one", () => {
		expect(unlocked(["s1"])).toEqual([true, true, false, false]);
	});

	it("opens every section before a passed one", () => {
		expect(unlocked(["s3"])).toEqual([true, true, true, true]);
	});

	it("keeps open what the server reported open", () => {
		expect(unlocked([], ["s3"])).toEqual([true, false, true, false]);
	});

	it("marks the passed sections", () => {
		expect(sectionStates(ids, new Set(["s2"])).map((s) => s.passed)).toEqual([
			false,
			true,
			false,
			false,
		]);
	});
});
