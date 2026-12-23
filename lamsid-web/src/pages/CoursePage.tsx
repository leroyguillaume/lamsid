import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { OfflineError } from "@/api/client";
import type { SectionOutline } from "@/api/types";
import { ArabicText } from "@/components/ArabicText";
import { Icon } from "@/components/Icon";
import { OfflineControl } from "@/components/OfflineControl";
import { ProgressBar } from "@/components/ProgressBar";
import { ErrorState, Loading } from "@/components/Status";
import { TopBar } from "@/components/TopBar";
import { useCourseProgress } from "@/data/hooks";
import { enroll } from "@/data/repository";
import { courseCategory } from "@/learning/category";
import type { SectionState } from "@/learning/unlock";
import { logger } from "@/lib/logger";
import { useOffline } from "@/offline/OfflineProvider";

interface SectionCardProps {
	section: SectionOutline;
	state: SectionState;
	number: number;
	/** Set on the first locked section: the number of the section whose quiz unlocks it. */
	unlockedBy: number | undefined;
}

function SectionCard({ section, state, number, unlockedBy }: SectionCardProps) {
	const { t } = useTranslation();
	if (!state.unlocked) {
		return (
			<li className="section-card section-card--locked">
				<div className="section-card__head">
					<span className="section-card__number">{number}</span>
					<div className="section-card__heading">
						<h2 className="section-card__title">{section.title}</h2>
						{unlockedBy !== undefined ? (
							<p className="section-card__note">
								{t("course.section.unlockHint", { number: unlockedBy })}
							</p>
						) : null}
					</div>
					<Icon name="lock" label={t("course.section.locked")} />
				</div>
			</li>
		);
	}
	return (
		<li className="section-card">
			<div className="section-card__head">
				<span className="section-card__number section-card__number--open">
					{number}
				</span>
				<div className="section-card__heading">
					<h2 className="section-card__title">{section.title}</h2>
					{state.passed ? (
						<p className="section-card__note section-card__note--passed">
							{t("course.section.passed")}
						</p>
					) : null}
				</div>
				{state.passed ? (
					<Icon
						name="check"
						tone="primary"
						label={t("course.section.passed")}
					/>
				) : null}
			</div>
			<ul className="section-card__items">
				{section.lessons.map((lesson) => (
					<li key={lesson.id}>
						<Link to={`/lessons/${lesson.id}`} className="row-link">
							<span className="row-link__label">{lesson.title}</span>
							<Icon name="chevron" tone="muted" />
						</Link>
					</li>
				))}
				<li>
					{section.questionCount > 0 ? (
						<Link
							to={`/sections/${section.id}/quiz`}
							className="row-link row-link--quiz"
						>
							<Icon name="flag" tone="muted" />
							<span className="row-link__label">
								{t("course.section.quiz")}
							</span>
							<span className="muted">
								{t("course.section.questionCount", {
									count: section.questionCount,
								})}
							</span>
						</Link>
					) : (
						<span className="row-link row-link--disabled">
							<Icon name="flag" />
							<span className="row-link__label">
								{t("course.section.noQuiz")}
							</span>
						</span>
					)}
				</li>
			</ul>
		</li>
	);
}

export function CoursePage() {
	const { t } = useTranslation();
	const { courseId = "" } = useParams();
	const progress = useCourseProgress(courseId);
	const { online } = useOffline();
	const navigate = useNavigate();
	const [enrolling, setEnrolling] = useState(false);
	const [enrollError, setEnrollError] = useState<string>();

	if (progress.status === "loading") {
		return <Loading />;
	}
	if (progress.status === "error") {
		return (
			<>
				<TopBar to="/" label={t("common.back")} />
				<ErrorState
					error={progress.error}
					onRetry={progress.reload}
					offlineMessage={t("errors.offlineNotDownloaded")}
				/>
			</>
		);
	}

	const { course, enrollment, pending, sections } = progress.data;
	// The API enrolls the learner with their first attempt, even one still queued.
	const started =
		enrollment !== undefined || pending.some((p) => p.courseId === course.id);
	const category = courseCategory(course);
	const passedCount = sections.filter((s) => s.passed).length;
	const firstLocked = sections.findIndex((s) => !s.unlocked);

	const firstLesson = course.sections[0]?.lessons[0];

	const start = async () => {
		setEnrolling(true);
		setEnrollError(undefined);
		try {
			await enroll(course.id);
			if (firstLesson) {
				await navigate(`/lessons/${firstLesson.id}`);
			} else {
				progress.reload();
			}
		} catch (error) {
			logger.warn("course.enroll_failed", {
				courseId: course.id,
				reason: String(error),
			});
			setEnrollError(
				t(error instanceof OfflineError ? "errors.offline" : "errors.server"),
			);
		} finally {
			setEnrolling(false);
		}
	};

	return (
		<>
			<TopBar to={`/categories/${category}`} label={t("common.back")} />
			<header className={`course-header category--${category}`}>
				<span className="chip chip--category">
					{t(`course.kind.${category}`)}
				</span>
				<div className="course-header__title">
					<h1 className="page-title">{course.title}</h1>
					<ArabicText size="md">{t(`course.glyph.${category}`)}</ArabicText>
				</div>
				{course.description ? (
					<p className="prose muted">{course.description}</p>
				) : null}
				{started ? (
					<div className="course-header__progress">
						<ProgressBar value={passedCount} max={sections.length} />
						<span className="muted">
							{t("course.progress", {
								passed: passedCount,
								total: sections.length,
							})}
						</span>
					</div>
				) : (
					<>
						<button
							type="button"
							className="button button--primary button--block"
							disabled={!online || enrolling}
							onClick={() => void start()}
						>
							{t("course.enroll")}
						</button>
						{enrollError ? (
							<p className="form__error" role="alert">
								{enrollError}
							</p>
						) : null}
					</>
				)}
				<OfflineControl course={course} />
			</header>
			<main className="page">
				<ol className="section-list">
					{course.sections.map((section, index) => {
						const state = sections[index];
						return state ? (
							<SectionCard
								key={section.id}
								section={section}
								state={state}
								number={index + 1}
								unlockedBy={index === firstLocked ? index : undefined}
							/>
						) : null;
					})}
				</ol>
			</main>
		</>
	);
}
