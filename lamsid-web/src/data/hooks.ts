import { useCallback } from "react";
import type { Course, Enrollment } from "@/api/types";
import {
	type CourseView,
	loadCourse,
	loadCourses,
	loadEnrollment,
	loadLearnerState,
} from "@/data/repository";
import { type Category, courseCategory } from "@/learning/category";
import {
	courseProgress,
	isCourseCompleted,
	type LearnerState,
	type PendingAttempt,
	passedSections,
} from "@/learning/progress";
import type { SectionState } from "@/learning/unlock";
import { useResource } from "@/lib/useResource";
import { pendingAttempts } from "@/offline/attempts";
import { useOffline } from "@/offline/OfflineProvider";

/** XP, enrollments and queued attempts, loaded again whenever queued attempts reach the server. */
export function useLearnerState() {
	const { syncCount, pendingCount } = useOffline();
	// biome-ignore lint/correctness/useExhaustiveDependencies: a sync or a queued attempt changes what loadLearnerState returns.
	const load = useCallback(() => loadLearnerState(), [syncCount, pendingCount]);
	return useResource(load);
}

export interface CatalogueCourse {
	course: Course;
	category: Category;
	enrollment: Enrollment | undefined;
	completed: boolean;
}

export interface CatalogueView {
	learner: LearnerState;
	/** The sections passed, pending attempts included. */
	passed: ReadonlySet<string>;
	/** The enrolled courses, then the published ones left to start. */
	courses: CatalogueCourse[];
}

/** Every course the learner can open, and where they stand in it. */
export function useCatalogue() {
	const { syncCount, pendingCount } = useOffline();
	// biome-ignore lint/correctness/useExhaustiveDependencies: a sync or a queued attempt changes the learner's state.
	const load = useCallback(async (): Promise<CatalogueView> => {
		const [published, learner] = await Promise.all([
			loadCourses(),
			loadLearnerState(),
		]);
		const passed = passedSections(learner.enrollments, learner.pending);
		const enrolled = new Set(learner.enrollments.map((e) => e.course.id));
		return {
			learner,
			passed,
			courses: [
				...learner.enrollments.map((enrollment) => ({
					course: enrollment.course,
					category: courseCategory(enrollment.course),
					enrollment,
					completed: isCourseCompleted(enrollment, passed),
				})),
				...published
					.filter((course) => !enrolled.has(course.id))
					.map((course) => ({
						course,
						category: courseCategory(course),
						enrollment: undefined,
						completed: false,
					})),
			],
		};
	}, [syncCount, pendingCount]);
	return useResource(load);
}

export interface CourseProgressView extends CourseView {
	enrollment: Enrollment | undefined;
	pending: PendingAttempt[];
	sections: SectionState[];
}

/** A course, the caller's enrollment in it and each section's state, pending attempts included. */
export function useCourseProgress(courseId: string) {
	const { syncCount, pendingCount } = useOffline();
	// biome-ignore lint/correctness/useExhaustiveDependencies: a sync or a queued attempt changes the progress.
	const load = useCallback(async (): Promise<CourseProgressView> => {
		const [view, enrollment, pending] = await Promise.all([
			loadCourse(courseId),
			loadEnrollment(courseId),
			pendingAttempts(),
		]);
		const sections = courseProgress(
			view.course.sections.map((s) => s.id),
			enrollment,
			pending,
		);
		return { ...view, enrollment, pending, sections };
	}, [courseId, syncCount, pendingCount]);
	return useResource(load, courseId);
}
