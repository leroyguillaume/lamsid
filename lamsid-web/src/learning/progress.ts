import type {
	Badge,
	BadgeAward,
	DailyQuizAttempt,
	Enrollment,
	Gamification,
	QuizAttempt,
	Streak,
} from "@/api/types";
import type { Category } from "@/learning/category";
import { daysBetween } from "@/learning/dates";
import { isPassing } from "@/learning/score";
import { type SectionState, sectionStates } from "@/learning/unlock";

/** A finished attempt at a section's quiz not yet recorded by the server. */
export interface PendingSectionAttempt {
	attempt: QuizAttempt;
	courseId: string;
}

/** A finished attempt at a daily quiz not yet recorded by the server. */
export interface PendingDailyAttempt {
	attempt: DailyQuizAttempt;
	courseId?: never;
}

export type PendingAttempt = PendingSectionAttempt | PendingDailyAttempt;

export function isSectionAttempt(
	pending: PendingAttempt,
): pending is PendingSectionAttempt {
	return pending.courseId !== undefined;
}

export function isDailyAttempt(
	pending: PendingAttempt,
): pending is PendingDailyAttempt {
	return pending.courseId === undefined;
}

/** What the device knows of the learner: the server's last word, and what it has not heard yet. */
export interface LearnerState {
	gamification: Gamification | undefined;
	enrollments: readonly Enrollment[];
	pending: readonly PendingAttempt[];
}

export const FIRST_PASS_XP = 50;
export const LATER_PASS_XP = 10;
export const DAILY_PASS_XP = 10;

export const BADGES: readonly Badge[] = [
	"first_section_passed",
	"first_course_completed",
	"ten_sections_passed",
	"seven_day_streak",
	"thirty_day_streak",
];

function passes(attempt: PendingAttempt["attempt"]): boolean {
	return isPassing(attempt.score, attempt.questionCount);
}

function byCompletion(pending: readonly PendingAttempt[]): PendingAttempt[] {
	return [...pending].sort((a, b) =>
		a.attempt.completedAt.localeCompare(b.attempt.completedAt),
	);
}

function serverPassed(enrollments: readonly Enrollment[]): Set<string> {
	const passed = new Set<string>();
	for (const enrollment of enrollments) {
		for (const section of enrollment.sections) {
			if (section.passedAt) {
				passed.add(section.sectionId);
			}
		}
	}
	return passed;
}

/** Every section passed, by the server's account or by a pending attempt. */
export function passedSections(
	enrollments: readonly Enrollment[],
	pending: readonly PendingAttempt[],
): Set<string> {
	const passed = serverPassed(enrollments);
	for (const { attempt } of pending.filter(isSectionAttempt)) {
		if (passes(attempt)) {
			passed.add(attempt.sectionId);
		}
	}
	return passed;
}

/** The state of each section of a course, pending attempts included. */
export function courseProgress(
	sectionIds: readonly string[],
	enrollment: Enrollment | undefined,
	pending: readonly PendingAttempt[],
): SectionState[] {
	const unlocked = new Set(
		enrollment?.sections.filter((s) => s.unlocked).map((s) => s.sectionId),
	);
	return sectionStates(
		sectionIds,
		passedSections(enrollment ? [enrollment] : [], pending),
		unlocked,
	);
}

/** Whether every section of an enrolled course is passed, or the server said it was completed. */
export function isCourseCompleted(
	enrollment: Enrollment,
	passed: ReadonlySet<string>,
): boolean {
	return (
		enrollment.completedAt != null ||
		(enrollment.sections.length > 0 &&
			enrollment.sections.every((s) => passed.has(s.sectionId)))
	);
}

/** Extends the server's latest run of days with the days of pending attempts. */
export function mergeStreak(
	streak: Streak,
	localDates: readonly string[],
): Streak {
	let { days } = streak;
	let lastDate = streak.lastDate ?? null;
	for (const date of [...new Set(localDates)].sort()) {
		if (lastDate === null) {
			days = 1;
			lastDate = date;
			continue;
		}
		const gap = daysBetween(lastDate, date);
		if (gap === 1) {
			days += 1;
			lastDate = date;
		} else if (gap > 1) {
			days = 1;
			lastDate = date;
		}
	}
	return { days, lastDate };
}

/** The streak as of `today`: a run that ended before yesterday is over. */
export function currentStreak(streak: Streak, today: string): number {
	if (!streak.lastDate) {
		return 0;
	}
	return daysBetween(streak.lastDate, today) <= 1 ? streak.days : 0;
}

function rewardKey(category: Category, localDate: string): string {
	return `${category}:${localDate}`;
}

/** The latest day each category's daily quiz earned its XP, by the server's account. */
function serverRewards(server: Gamification | undefined): Set<string> {
	// An answer cached before the API had daily quizzes lacks the field.
	const rewards = server?.dailyQuizzes ?? [];
	return new Set(rewards.map((r) => rewardKey(r.category, r.lastRewardedDate)));
}

/** Whether the category's daily quiz has earned its XP today, pending attempts included. */
export function isDailyQuizDone(
	state: LearnerState,
	category: Category,
	today: string,
): boolean {
	return (
		serverRewards(state.gamification).has(rewardKey(category, today)) ||
		state.pending
			.filter(isDailyAttempt)
			.some(
				({ attempt }) =>
					attempt.category === category &&
					attempt.localDate === today &&
					passes(attempt),
			)
	);
}

export interface LocalGamification {
	xp: number;
	streak: Streak;
	badges: BadgeAward[];
	completedCourses: number;
}

/** XP, streak and badges, with what pending attempts will earn once recorded. */
export function localGamification(state: LearnerState): LocalGamification {
	const server = state.gamification;
	const pending = byCompletion(state.pending);
	const passed = serverPassed(state.enrollments);
	const rewarded = serverRewards(server);

	let xp = server?.xp ?? 0;
	for (const { attempt } of pending.filter(isDailyAttempt)) {
		const key = rewardKey(attempt.category, attempt.localDate);
		if (passes(attempt) && !rewarded.has(key)) {
			xp += DAILY_PASS_XP;
			rewarded.add(key);
		}
	}
	for (const { attempt } of pending.filter(isSectionAttempt)) {
		if (!passes(attempt)) {
			continue;
		}
		xp += passed.has(attempt.sectionId) ? LATER_PASS_XP : FIRST_PASS_XP;
		passed.add(attempt.sectionId);
	}

	const streak = mergeStreak(
		server?.streak ?? { days: 0, lastDate: null },
		pending.map(({ attempt }) => attempt.localDate),
	);
	const completedCourses = state.enrollments.filter((e) =>
		isCourseCompleted(e, passed),
	).length;
	const earned: Record<Badge, boolean> = {
		first_section_passed: passed.size >= 1,
		ten_sections_passed: passed.size >= 10,
		first_course_completed: completedCourses >= 1,
		seven_day_streak: streak.days >= 7,
		thirty_day_streak: streak.days >= 30,
	};
	const lastPending = pending.at(-1)?.attempt.completedAt ?? null;
	const awards =
		server?.badges ?? BADGES.map((badge) => ({ badge, awardedAt: null }));
	const badges = awards.map(({ badge, awardedAt }) => ({
		badge,
		awardedAt: awardedAt ?? (earned[badge] ? lastPending : null),
	}));
	return { xp, streak, badges, completedCourses };
}

export interface AttemptOutcome {
	xpGained: number;
	xpTotal: number;
	streak: Streak;
	newBadges: Badge[];
	unlockedSectionIds: string[];
}

/** What one more attempt changes: the XP it earns, the badges and sections it unlocks. */
export function attemptOutcome(
	before: LearnerState,
	attempt: PendingAttempt,
	sectionIds: readonly string[],
): AttemptOutcome {
	const after: LearnerState = {
		...before,
		pending: [...before.pending, attempt],
	};
	const g0 = localGamification(before);
	const g1 = localGamification(after);
	const enrollment = before.enrollments.find(
		(e) => e.course.id === attempt.courseId,
	);
	const unlocked0 = courseProgress(sectionIds, enrollment, before.pending);
	const unlocked1 = courseProgress(sectionIds, enrollment, after.pending);
	const awarded = (badges: BadgeAward[]) =>
		new Set(badges.filter((b) => b.awardedAt).map((b) => b.badge));
	const awarded0 = awarded(g0.badges);
	return {
		xpGained: g1.xp - g0.xp,
		xpTotal: g1.xp,
		streak: g1.streak,
		newBadges: [...awarded(g1.badges)].filter((badge) => !awarded0.has(badge)),
		unlockedSectionIds: unlocked1
			.filter((s, i) => s.unlocked && !unlocked0[i]?.unlocked)
			.map((s) => s.sectionId),
	};
}
