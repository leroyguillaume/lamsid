import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";
import type { Section, SectionOutline } from "@/api/types";
import { QuizRunner } from "@/components/QuizRunner";
import { ErrorState, Loading } from "@/components/Status";
import { TopBar } from "@/components/TopBar";
import { useCourseProgress } from "@/data/hooks";
import { loadSection } from "@/data/repository";
import { useResource } from "@/lib/useResource";

/** Where the next section starts: its first lesson, or its quiz. */
function nextSectionUrl(next: SectionOutline | undefined): string | undefined {
	if (!next) {
		return undefined;
	}
	const firstLesson = next.lessons[0];
	return firstLesson
		? `/lessons/${firstLesson.id}`
		: `/sections/${next.id}/quiz`;
}

function QuizWithCourse({ section }: { section: Section }) {
	const { t } = useTranslation();
	const progress = useCourseProgress(section.courseId);
	const [attempt, setAttempt] = useState(0);
	if (progress.status === "loading") {
		return <Loading />;
	}
	if (progress.status === "error") {
		return <ErrorState error={progress.error} onRetry={progress.reload} />;
	}
	const sectionIndex = progress.data.course.sections.findIndex(
		(s) => s.id === section.id,
	);
	if (!progress.data.sections[sectionIndex]?.unlocked) {
		return (
			<>
				<TopBar
					to={`/courses/${section.courseId}`}
					label={t("quiz.quit")}
					icon="close"
				/>
				<p className="status status__message">{t("course.locked")}</p>
			</>
		);
	}
	const { course } = progress.data;
	return (
		<QuizRunner
			key={`${section.id}:${attempt}`}
			questions={section.questions}
			context={t("quiz.context", {
				course: course.title,
				section: sectionIndex + 1,
			})}
			exit={{ to: `/courses/${course.id}`, label: t("result.backToCourse") }}
			nextUrl={nextSectionUrl(course.sections[sectionIndex + 1])}
			sectionIds={course.sections.map((s) => s.id)}
			createAttempt={(finished) => ({
				courseId: section.courseId,
				attempt: { ...finished, sectionId: section.id },
			})}
			onRetry={() => setAttempt((n) => n + 1)}
		/>
	);
}

export function QuizPage() {
	const { t } = useTranslation();
	const { sectionId = "" } = useParams();
	const section = useResource(
		useCallback(() => loadSection(sectionId), [sectionId]),
		sectionId,
	);
	if (section.status === "loading") {
		return <Loading />;
	}
	if (section.status === "error") {
		return (
			<>
				<TopBar to="/" label={t("common.back")} />
				<ErrorState
					error={section.error}
					onRetry={section.reload}
					offlineMessage={t("errors.offlineNotDownloaded")}
				/>
			</>
		);
	}
	return <QuizWithCourse section={section.data} />;
}
