import { describe, expect, it } from "vitest";
import type { Enrollment, Gamification } from "@/api/types";
import {
	attemptOutcome,
	courseProgress,
	currentStreak,
	isDailyQuizDone,
	type LearnerState,
	localGamification,
	mergeStreak,
	type PendingAttempt,
	type PendingDailyAttempt,
} from "@/learning/progress";
import { alphabetCourse } from "@/test/fixtures";

const pkg = alphabetCourse();
const sectionIds = pkg.sections.map((s) => s.id);
const [s1 = "", s2 = "", s3 = ""] = sectionIds;

function enrollment(passed: string[] = []): Enrollment {
	return {
		course: pkg.course,
		enrolledAt: "2026-12-01T10:00:00Z",
		completedAt: null,
		sections: sectionIds.map((sectionId, index) => ({
			sectionId,
			unlocked: index === 0 || passed.includes(sectionIds[index - 1] ?? ""),
			passedAt: passed.includes(sectionId) ? "2026-12-02T10:00:00Z" : null,
		})),
	};
}

function attempt(
	sectionId: string,
	score: number,
	day = "2026-12-10",
	questionCount = 5,
): PendingAttempt {
	return {
		courseId: pkg.course.id,
		attempt: {
			id: crypto.randomUUID(),
			sectionId,
			score,
			questionCount,
			completedAt: `${day}T12:00:00Z`,
			localDate: day,
		},
	};
}

function dailyAttempt(score: number, day = "2026-12-10"): PendingDailyAttempt {
	return {
		attempt: {
			id: crypto.randomUUID(),
			category: "literary",
			score,
			questionCount: 5,
			completedAt: `${day}T12:00:00Z`,
			localDate: day,
		},
	};
}

/** The server's account of a learner rewarded for the daily quiz on `day`. */
function rewardedOn(day: string): Gamification {
	return {
		xp: 10,
		streak: { days: 1, lastDate: day },
		badges: noBadges,
		dailyQuizzes: [{ category: "literary", lastRewardedDate: day }],
	};
}

const noBadges: Gamification["badges"] = [
	{ badge: "first_section_passed", awardedAt: null },
	{ badge: "first_course_completed", awardedAt: null },
	{ badge: "ten_sections_passed", awardedAt: null },
	{ badge: "seven_day_streak", awardedAt: null },
	{ badge: "thirty_day_streak", awardedAt: null },
];

function state(overrides: Partial<LearnerState> = {}): LearnerState {
	return {
		gamification: {
			xp: 0,
			streak: { days: 0, lastDate: null },
			badges: noBadges,
			dailyQuizzes: [],
		},
		enrollments: [enrollment()],
		pending: [],
		...overrides,
	};
}

describe("course progress", () => {
	it("counts a pending passing attempt as a pass, and unlocks what follows", () => {
		const sections = courseProgress(sectionIds, enrollment(), [attempt(s1, 4)]);
		expect(sections.map((s) => [s.passed, s.unlocked])).toEqual([
			[true, true],
			[false, true],
			[false, false],
		]);
	});

	it("ignores a pending failing attempt", () => {
		const sections = courseProgress(sectionIds, enrollment(), [attempt(s1, 3)]);
		expect(sections.map((s) => s.unlocked)).toEqual([true, false, false]);
	});

	it("follows the rule without an enrollment", () => {
		expect(
			courseProgress(sectionIds, undefined, []).map((s) => s.unlocked),
		).toEqual([true, false, false]);
	});
});

describe("streak", () => {
	it("extends the server's run with the following days", () => {
		expect(
			mergeStreak({ days: 3, lastDate: "2026-12-09" }, [
				"2026-12-10",
				"2026-12-11",
			]),
		).toEqual({
			days: 5,
			lastDate: "2026-12-11",
		});
	});

	it("counts a day once", () => {
		expect(
			mergeStreak({ days: 3, lastDate: "2026-12-09" }, [
				"2026-12-09",
				"2026-12-10",
				"2026-12-10",
			]),
		).toEqual({
			days: 4,
			lastDate: "2026-12-10",
		});
	});

	it("starts again after a gap", () => {
		expect(
			mergeStreak({ days: 6, lastDate: "2026-12-01" }, ["2026-12-05"]),
		).toEqual({
			days: 1,
			lastDate: "2026-12-05",
		});
	});

	it("shows a run that ended yesterday or today, and 0 for an older one", () => {
		const streak = { days: 4, lastDate: "2026-12-10" };
		expect(currentStreak(streak, "2026-12-10")).toBe(4);
		expect(currentStreak(streak, "2026-12-11")).toBe(4);
		expect(currentStreak(streak, "2026-12-12")).toBe(0);
		expect(currentStreak({ days: 0, lastDate: null }, "2026-12-12")).toBe(0);
	});
});

describe("local gamification", () => {
	it("earns 50 XP for a first pass, 10 for each later one, none for a failure", () => {
		const local = localGamification(
			state({ pending: [attempt(s1, 5), attempt(s1, 4), attempt(s2, 1)] }),
		);
		expect(local.xp).toBe(60);
	});

	it("earns 10 XP for a section the server already counts as passed", () => {
		const local = localGamification(
			state({
				gamification: {
					xp: 50,
					streak: { days: 1, lastDate: "2026-12-02" },
					badges: noBadges,
					dailyQuizzes: [],
				},
				enrollments: [enrollment([s1])],
				pending: [attempt(s1, 5)],
			}),
		);
		expect(local.xp).toBe(60);
	});

	it("awards the badges pending attempts earn", () => {
		const pending = [attempt(s1, 5), attempt(s2, 5), attempt(s3, 5)];
		const local = localGamification(state({ pending }));
		const awarded = local.badges.filter((b) => b.awardedAt).map((b) => b.badge);
		expect(awarded).toEqual(["first_section_passed", "first_course_completed"]);
		expect(local.completedCourses).toBe(1);
	});

	it("starts from nothing when the server was never reached", () => {
		const local = localGamification({
			gamification: undefined,
			enrollments: [],
			pending: [attempt(s1, 5)],
		});
		expect(local.xp).toBe(50);
		expect(local.badges).toHaveLength(5);
		expect(local.streak).toEqual({ days: 1, lastDate: "2026-12-10" });
	});
});

describe("attempt outcome", () => {
	it("reports the XP, the badge and the section a first pass brings", () => {
		const outcome = attemptOutcome(state(), attempt(s1, 4), sectionIds);
		expect(outcome).toMatchObject({
			xpGained: 50,
			xpTotal: 50,
			newBadges: ["first_section_passed"],
			unlockedSectionIds: [s2],
		});
	});

	it("reports nothing new for a failure", () => {
		const outcome = attemptOutcome(state(), attempt(s1, 2), sectionIds);
		expect(outcome).toMatchObject({
			xpGained: 0,
			newBadges: [],
			unlockedSectionIds: [],
		});
	});

	it("counts the attempts still queued before this one", () => {
		const outcome = attemptOutcome(
			state({ pending: [attempt(s1, 5)] }),
			attempt(s1, 5),
			sectionIds,
		);
		expect(outcome).toMatchObject({ xpGained: 10, xpTotal: 60, newBadges: [] });
	});
});

describe("daily quizzes", () => {
	it("earn 10 XP for the first pass of each day", () => {
		const local = localGamification(
			state({
				pending: [
					dailyAttempt(3),
					dailyAttempt(4),
					dailyAttempt(5),
					dailyAttempt(5, "2026-12-11"),
				],
			}),
		);

		expect(local.xp).toBe(20);
		expect(local.streak).toEqual({ days: 2, lastDate: "2026-12-11" });
	});

	it("earn nothing more on a day the server already rewarded", () => {
		const local = localGamification(
			state({
				gamification: rewardedOn("2026-12-10"),
				pending: [dailyAttempt(5)],
			}),
		);

		expect(local.xp).toBe(10);
	});

	it("are done for the day only, by the server's account or a pending pass", () => {
		const recorded = state({ gamification: rewardedOn("2026-12-10") });
		const pending = state({ pending: [dailyAttempt(4)] });
		const failed = state({ pending: [dailyAttempt(3)] });

		const done = [recorded, pending, failed].map((learner) =>
			["2026-12-10", "2026-12-11"].map((day) =>
				isDailyQuizDone(learner, "literary", day),
			),
		);

		expect(done).toEqual([
			[true, false],
			[true, false],
			[false, false],
		]);
	});
});
