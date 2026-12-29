import { api, call, isNotFound, OfflineError } from "@/api/client";
import type {
	Course,
	CourseDetail,
	Enrollment,
	Gamification,
	Lesson,
	Question,
	Section,
} from "@/api/types";
import { type Category, courseCategory } from "@/learning/category";
import { type LearnerState, passedSections } from "@/learning/progress";
import { drawDailyQuiz } from "@/learning/shuffle";
import { pendingAttempts } from "@/offline/attempts";
import { cacheKeys, readCache, writeCache } from "@/offline/cache";
import type { StoredPackage } from "@/offline/db";
import {
	findLesson,
	findSection,
	getPackage,
	listPackages,
	packageToCourse,
} from "@/offline/packages";

const PER_PAGE = 100;

/**
 * Reads from the API and keeps the answer; offline, falls back to the last
 * answer kept, and rethrows when there is none.
 */
async function networkFirst<T>(
	key: string,
	fetch: () => Promise<T>,
): Promise<T> {
	try {
		const value = await fetch();
		await writeCache(key, value);
		return value;
	} catch (error) {
		if (error instanceof OfflineError) {
			const cached = await readCache<T>(key);
			if (cached !== undefined) {
				return cached;
			}
		}
		throw error;
	}
}

async function allPages<T>(
	fetchPage: (page: number) => Promise<{ items: T[]; total: number }>,
): Promise<T[]> {
	const items: T[] = [];
	for (let page = 1; ; page++) {
		const result = await fetchPage(page);
		items.push(...result.items);
		if (result.items.length === 0 || items.length >= result.total) {
			return items;
		}
	}
}

/** Every course the API lists for the caller, from the network only. */
export function fetchCourses(): Promise<Course[]> {
	return allPages((page) =>
		call(
			api.GET("/v1/courses", {
				params: { query: { page, perPage: PER_PAGE } },
			}),
		),
	);
}

export function loadCourses(): Promise<Course[]> {
	return networkFirst(cacheKeys.courses, fetchCourses);
}

export function loadEnrollments(): Promise<Enrollment[]> {
	return networkFirst(cacheKeys.enrollments, () =>
		allPages((page) =>
			call(
				api.GET("/v1/users/me/enrollments", {
					params: { query: { page, perPage: PER_PAGE } },
				}),
			),
		),
	);
}

export function loadGamification(): Promise<Gamification> {
	return networkFirst(cacheKeys.gamification, () =>
		call(api.GET("/v1/users/me/gamification")),
	);
}

async function readCached<T>(load: () => Promise<T>, fallback: T): Promise<T> {
	try {
		return await load();
	} catch (error) {
		if (error instanceof OfflineError) {
			return fallback;
		}
		throw error;
	}
}

/** The learner's XP, enrollments and queued attempts, from the API or, offline, from the device. */
export async function loadLearnerState(): Promise<LearnerState> {
	const [gamification, enrollments, pending] = await Promise.all([
		readCached<Gamification | undefined>(loadGamification, undefined),
		readCached<Enrollment[]>(loadEnrollments, []),
		pendingAttempts(),
	]);
	return { gamification, enrollments, pending };
}

/** The learner's state as last stored on the device, without asking the API. */
export async function loadCachedLearnerState(): Promise<LearnerState> {
	const [gamification, enrollments, pending] = await Promise.all([
		readCache<Gamification>(cacheKeys.gamification),
		readCache<Enrollment[]>(cacheKeys.enrollments),
		pendingAttempts(),
	]);
	return { gamification, enrollments: enrollments ?? [], pending };
}

export interface CourseView {
	course: CourseDetail;
	stored: StoredPackage | undefined;
	/** Whether `course` comes from the downloaded package, the device being offline. */
	fromPackage: boolean;
}

export async function loadCourse(courseId: string): Promise<CourseView> {
	const stored = await getPackage(courseId);
	try {
		const course = await networkFirst(cacheKeys.course(courseId), () =>
			call(
				api.GET("/v1/courses/{courseId}", { params: { path: { courseId } } }),
			),
		);
		return { course, stored, fromPackage: false };
	} catch (error) {
		if (error instanceof OfflineError && stored) {
			return {
				course: packageToCourse(stored.package),
				stored,
				fromPackage: true,
			};
		}
		throw error;
	}
}

async function updateCachedEnrollment(enrollment: Enrollment): Promise<void> {
	const cached = (await readCache<Enrollment[]>(cacheKeys.enrollments)) ?? [];
	await writeCache(cacheKeys.enrollments, [
		enrollment,
		...cached.filter((e) => e.course.id !== enrollment.course.id),
	]);
}

/** The caller's enrollment in a course, `undefined` when not enrolled. */
export async function loadEnrollment(
	courseId: string,
): Promise<Enrollment | undefined> {
	try {
		const enrollment = await call(
			api.GET("/v1/users/me/enrollments/{courseId}", {
				params: { path: { courseId } },
			}),
		);
		await updateCachedEnrollment(enrollment);
		return enrollment;
	} catch (error) {
		if (isNotFound(error)) {
			return undefined;
		}
		if (error instanceof OfflineError) {
			const cached = await readCache<Enrollment[]>(cacheKeys.enrollments);
			return cached?.find((e) => e.course.id === courseId);
		}
		throw error;
	}
}

export async function enroll(courseId: string): Promise<Enrollment> {
	const enrollment = await call(
		api.PUT("/v1/users/me/enrollments/{courseId}", {
			params: { path: { courseId } },
		}),
	);
	await updateCachedEnrollment(enrollment);
	return enrollment;
}

async function networkThenPackage<T>(
	fetch: () => Promise<T>,
	find: () => Promise<T | undefined>,
): Promise<T> {
	try {
		return await fetch();
	} catch (error) {
		if (error instanceof OfflineError) {
			const found = await find();
			if (found) {
				return found;
			}
		}
		throw error;
	}
}

export function loadLesson(lessonId: string): Promise<Lesson> {
	return networkThenPackage(
		() =>
			call(
				api.GET("/v1/lessons/{lessonId}", { params: { path: { lessonId } } }),
			),
		() => findLesson(lessonId),
	);
}

export function loadSection(sectionId: string): Promise<Section> {
	return networkThenPackage(
		() =>
			call(
				api.GET("/v1/sections/{sectionId}", {
					params: { path: { sectionId } },
				}),
			),
		() => findSection(sectionId),
	);
}

/** A daily quiz from the downloaded courses, `undefined` when they hold no passed section. */
async function drawFromPackages(
	category: Category,
): Promise<Question[] | undefined> {
	const [packages, { enrollments, pending }] = await Promise.all([
		listPackages(),
		loadCachedLearnerState(),
	]);
	const passed = passedSections(enrollments, pending);
	const questions = packages
		.filter((stored) => courseCategory(stored.package.course) === category)
		.flatMap((stored) => stored.package.sections)
		.filter((section) => passed.has(section.id))
		.flatMap((section) => section.questions);
	return questions.length > 0 ? drawDailyQuiz(questions) : undefined;
}

/** A fresh draw of questions from the sections passed in the category. */
export function loadDailyQuiz(category: Category): Promise<Question[]> {
	return networkThenPackage(
		async () => {
			const quiz = await call(
				api.GET("/v1/users/me/daily-quizzes/{category}", {
					params: { path: { category } },
				}),
			);
			return quiz.questions;
		},
		() => drawFromPackages(category),
	);
}
