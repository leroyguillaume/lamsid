import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import type { Lesson } from "@/api/types";
import { ElementView } from "@/components/ElementView";
import { ProgressBar } from "@/components/ProgressBar";
import { ErrorState, Loading } from "@/components/Status";
import { TopBar } from "@/components/TopBar";
import { type CourseProgressView, useCourseProgress } from "@/data/hooks";
import { loadLesson } from "@/data/repository";
import { useResource } from "@/lib/useResource";

interface LessonPlace {
	sectionNumber: number;
	lessonNumber: number;
	unlocked: boolean;
	/** Where "next" leads after the last element. */
	next: {
		to: string;
		label: "lesson.nextLesson" | "lesson.toQuiz" | "lesson.backToCourse";
	};
}

function placeOf(
	lesson: Lesson,
	progress: CourseProgressView,
): LessonPlace | undefined {
	const sectionIndex = progress.course.sections.findIndex(
		(s) => s.id === lesson.sectionId,
	);
	const section = progress.course.sections[sectionIndex];
	if (!section) {
		return undefined;
	}
	const lessonIndex = section.lessons.findIndex((l) => l.id === lesson.id);
	const following = section.lessons[lessonIndex + 1];
	const courseUrl = `/courses/${lesson.courseId}`;
	return {
		sectionNumber: sectionIndex + 1,
		lessonNumber: lessonIndex + 1,
		unlocked: progress.sections[sectionIndex]?.unlocked ?? false,
		next: following
			? { to: `/lessons/${following.id}`, label: "lesson.nextLesson" }
			: section.questionCount > 0
				? { to: `/sections/${section.id}/quiz`, label: "lesson.toQuiz" }
				: { to: courseUrl, label: "lesson.backToCourse" },
	};
}

function LessonSteps({
	lesson,
	progress,
}: {
	lesson: Lesson;
	progress: CourseProgressView;
}) {
	const { t } = useTranslation();
	const [step, setStep] = useState(0);
	const courseUrl = `/courses/${lesson.courseId}`;
	const place = placeOf(lesson, progress);
	const quit = <TopBar to={courseUrl} label={t("lesson.quit")} icon="close" />;

	if (!place?.unlocked) {
		return (
			<>
				{quit}
				<p className="status status__message">{t("course.locked")}</p>
			</>
		);
	}

	const total = lesson.elements.length;
	const element = lesson.elements[step];
	const isLast = step >= total - 1;

	return (
		<div className="flow">
			<div className="flow__header">
				<TopBar to={courseUrl} label={t("lesson.quit")} icon="close">
					<ProgressBar
						value={Math.min(step + 1, total)}
						max={total}
						size="md"
					/>
					<span className="flow__step">
						{t("lesson.step", { current: Math.min(step + 1, total), total })}
					</span>
				</TopBar>
				<p className="flow__context">
					{t("lesson.context", {
						course: progress.course.title,
						section: place.sectionNumber,
						lesson: place.lessonNumber,
					})}
				</p>
				<h1 className="flow__title">{lesson.title}</h1>
			</div>
			<main className="flow__body">
				{element ? (
					<ElementView key={element.id} element={element} />
				) : (
					<p className="empty">{t("lesson.empty")}</p>
				)}
			</main>
			<div className="flow__footer">
				{isLast ? (
					<Link
						to={place.next.to}
						className="button button--primary button--block"
					>
						{t(place.next.label)}
					</Link>
				) : (
					<button
						type="button"
						className="button button--primary button--block"
						onClick={() => setStep((s) => s + 1)}
					>
						{t("lesson.next")}
					</button>
				)}
			</div>
		</div>
	);
}

function LessonWithCourse({ lesson }: { lesson: Lesson }) {
	const progress = useCourseProgress(lesson.courseId);
	if (progress.status === "loading") {
		return <Loading />;
	}
	if (progress.status === "error") {
		return <ErrorState error={progress.error} onRetry={progress.reload} />;
	}
	return (
		<LessonSteps key={lesson.id} lesson={lesson} progress={progress.data} />
	);
}

export function LessonPage() {
	const { t } = useTranslation();
	const { lessonId = "" } = useParams();
	const lesson = useResource(
		useCallback(() => loadLesson(lessonId), [lessonId]),
		lessonId,
	);
	if (lesson.status === "loading") {
		return <Loading />;
	}
	if (lesson.status === "error") {
		return (
			<>
				<TopBar to="/" label={t("common.back")} />
				<ErrorState
					error={lesson.error}
					onRetry={lesson.reload}
					offlineMessage={t("errors.offlineNotDownloaded")}
				/>
			</>
		);
	}
	return <LessonWithCourse lesson={lesson.data} />;
}
