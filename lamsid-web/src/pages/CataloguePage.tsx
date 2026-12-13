import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { Course, Enrollment } from "@/api/types";
import { ArabicText } from "@/components/ArabicText";
import { Icon } from "@/components/Icon";
import { ProgressBar } from "@/components/ProgressBar";
import { ErrorState, Loading } from "@/components/Status";
import { useLearnerState } from "@/data/hooks";
import { loadCourses } from "@/data/repository";
import { localDate } from "@/learning/dates";
import {
	currentStreak,
	isCourseCompleted,
	localGamification,
	passedSections,
} from "@/learning/progress";
import { useResource } from "@/lib/useResource";
import { useOffline } from "@/offline/OfflineProvider";
import { isOutdated } from "@/offline/packages";

type CourseLook = "literary" | "darija" | "islam";

export function courseLook(
	course: Pick<Course, "kind" | "variant">,
): CourseLook {
	return course.kind === "islam" ? "islam" : (course.variant ?? "literary");
}

interface CourseCardProps {
	course: Course;
	enrollment: Enrollment | undefined;
	passed: ReadonlySet<string>;
}

function CourseCard({ course, enrollment, passed }: CourseCardProps) {
	const { t } = useTranslation();
	const { packages } = useOffline();
	const look = courseLook(course);
	const stored = packages.get(course.id);
	const total = enrollment?.sections.length ?? 0;
	const passedCount =
		enrollment?.sections.filter((s) => passed.has(s.sectionId)).length ?? 0;
	const completed = enrollment ? isCourseCompleted(enrollment, passed) : false;

	let status = <span className="muted">{t("catalogue.notStarted")}</span>;
	if (completed) {
		status = (
			<span className="chip chip--green">
				<Icon name="check" size={15} />
				{t("catalogue.done")}
			</span>
		);
	} else if (enrollment) {
		status = (
			<>
				<ProgressBar value={passedCount} max={total} />
				<span className="course-card__count">
					{t("catalogue.passedOf", { passed: passedCount, total })}
				</span>
			</>
		);
	}

	return (
		<li>
			<Link to={`/courses/${course.id}`} className="course-card">
				<div className="course-card__tile">
					<ArabicText size="sm">{t(`course.glyph.${look}`)}</ArabicText>
				</div>
				<div className="course-card__body">
					<div className="course-card__title">
						<span>{course.title}</span>
						{stored ? (
							<Icon
								name="download"
								size={16}
								tone="muted"
								label={t(
									isOutdated(stored, course.packageVersion)
										? "course.updateAvailable"
										: "offline.availableOffline",
								)}
							/>
						) : null}
					</div>
					<div className="course-card__meta">
						{t(`course.kind.${look}`)}
						{enrollment
							? ` · ${t("course.sectionCount", { count: total })}`
							: null}
					</div>
					<div className="course-card__status">{status}</div>
				</div>
			</Link>
		</li>
	);
}

export function CataloguePage() {
	const { t } = useTranslation();
	const learner = useLearnerState();
	const courses = useResource(useCallback(() => loadCourses(), []));

	if (courses.status === "loading" || learner.status === "loading") {
		return <Loading />;
	}
	if (courses.status === "error") {
		return <ErrorState error={courses.error} onRetry={courses.reload} />;
	}
	if (learner.status === "error") {
		return <ErrorState error={learner.error} onRetry={learner.reload} />;
	}

	const { enrollments, pending } = learner.data;
	const passed = passedSections(enrollments, pending);
	const gamification = localGamification(learner.data);
	const streak = currentStreak(gamification.streak, localDate(new Date()));
	const byCourse = new Map(enrollments.map((e) => [e.course.id, e]));
	const groups = [
		{
			key: "inProgress",
			courses: enrollments
				.filter((e) => !isCourseCompleted(e, passed))
				.map((e) => e.course),
		},
		{
			key: "completed",
			courses: enrollments
				.filter((e) => isCourseCompleted(e, passed))
				.map((e) => e.course),
		},
		{
			key: "toStart",
			courses: courses.data.filter((c) => !byCourse.has(c.id)),
		},
	] as const;

	return (
		<>
			<header className="page-header">
				<h1 className="page-title">{t("catalogue.title")}</h1>
				<div className="page-header__chips">
					<span
						className="chip chip--amber"
						title={t("catalogue.streak", { count: streak })}
					>
						<Icon
							name="flame"
							size={15}
							label={t("catalogue.streak", { count: streak })}
						/>
						{streak}
					</span>
					<span className="chip chip--green">
						{t("catalogue.xp", { xp: gamification.xp })}
					</span>
				</div>
			</header>
			<main className="page">
				{courses.data.length === 0 && enrollments.length === 0 ? (
					<p className="empty">{t("catalogue.empty")}</p>
				) : null}
				{groups.map((group) =>
					group.courses.length > 0 ? (
						<section key={group.key} className="group">
							<h2 className="group__title">{t(`catalogue.${group.key}`)}</h2>
							<ul className="card-list">
								{group.courses.map((course) => (
									<CourseCard
										key={course.id}
										course={course}
										enrollment={byCourse.get(course.id)}
										passed={passed}
									/>
								))}
							</ul>
						</section>
					) : null,
				)}
			</main>
		</>
	);
}
