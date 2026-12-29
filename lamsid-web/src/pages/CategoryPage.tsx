import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import { ArabicText } from "@/components/ArabicText";
import { Icon } from "@/components/Icon";
import { ProgressBar } from "@/components/ProgressBar";
import { ErrorState, Loading } from "@/components/Status";
import { type CatalogueCourse, useCatalogue } from "@/data/hooks";
import { type Category, isCategory } from "@/learning/category";
import { localDate } from "@/learning/dates";
import { DAILY_PASS_XP, isDailyQuizDone } from "@/learning/progress";
import { useOffline } from "@/offline/OfflineProvider";
import { isOutdated } from "@/offline/packages";
import { NotFoundPage } from "@/pages/NotFoundPage";

interface CourseCardProps {
	item: CatalogueCourse;
	category: Category;
	passed: ReadonlySet<string>;
}

function CourseCard({ item, category, passed }: CourseCardProps) {
	const { t } = useTranslation();
	const { packages } = useOffline();
	const { course, enrollment, completed } = item;
	const stored = packages.get(course.id);
	const total = enrollment?.sections.length ?? 0;
	const passedCount =
		enrollment?.sections.filter((s) => passed.has(s.sectionId)).length ?? 0;

	let status = <span className="muted">{t("catalogue.notStarted")}</span>;
	if (completed) {
		status = (
			<span className="chip chip--category">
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
					<ArabicText size="sm">{t(`course.glyph.${category}`)}</ArabicText>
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
					{enrollment ? (
						<div className="course-card__meta">
							{t("course.sectionCount", { count: total })}
						</div>
					) : null}
					<div className="course-card__status">{status}</div>
				</div>
			</Link>
		</li>
	);
}

function DailyQuizCard({
	category,
	done,
}: {
	category: Category;
	done: boolean;
}) {
	const { t } = useTranslation();
	return (
		<Link to={`/categories/${category}/daily-quiz`} className="course-card">
			<div className="course-card__tile">
				<Icon name="flag" size={28} />
			</div>
			<div className="course-card__body">
				<div className="course-card__title">{t("catalogue.dailyQuiz")}</div>
				<div className="course-card__status">
					{done ? (
						<span className="chip chip--category">
							<Icon name="check" size={15} />
							{t("catalogue.done")}
						</span>
					) : (
						<span className="muted">
							{t("catalogue.dailyQuizXp", { xp: DAILY_PASS_XP })}
						</span>
					)}
				</div>
			</div>
		</Link>
	);
}

function CategoryCourses({ category }: { category: Category }) {
	const { t } = useTranslation();
	const catalogue = useCatalogue();

	if (catalogue.status === "loading") {
		return <Loading />;
	}
	if (catalogue.status === "error") {
		return <ErrorState error={catalogue.error} onRetry={catalogue.reload} />;
	}

	const { learner, passed } = catalogue.data;
	const courses = catalogue.data.courses.filter((c) => c.category === category);
	const hasPassedSection = courses.some((c) =>
		c.enrollment?.sections.some((s) => passed.has(s.sectionId)),
	);
	const groups = [
		{
			key: "inProgress",
			courses: courses.filter((c) => c.enrollment && !c.completed),
		},
		{ key: "toStart", courses: courses.filter((c) => !c.enrollment) },
		{ key: "completed", courses: courses.filter((c) => c.completed) },
	] as const;

	return (
		<main className="page">
			{courses.length === 0 ? (
				<p className="empty">{t("catalogue.empty")}</p>
			) : null}
			{hasPassedSection ? (
				<DailyQuizCard
					category={category}
					done={isDailyQuizDone(learner, category, localDate(new Date()))}
				/>
			) : null}
			{groups.map((group) =>
				group.courses.length > 0 ? (
					<section key={group.key} className="group">
						<h2 className="group__title">{t(`catalogue.${group.key}`)}</h2>
						<ul className="card-list">
							{group.courses.map((item) => (
								<CourseCard
									key={item.course.id}
									item={item}
									category={category}
									passed={passed}
								/>
							))}
						</ul>
					</section>
				) : null,
			)}
		</main>
	);
}

/** The courses of one category, those in progress first. */
export function CategoryPage() {
	const { t } = useTranslation();
	const { category } = useParams();
	if (!isCategory(category)) {
		return <NotFoundPage />;
	}
	return (
		<div className={`category category--${category}`}>
			<header className="category__header">
				<Link
					to="/"
					className="icon-button category__back"
					aria-label={t("common.back")}
				>
					<Icon name="back" size={22} />
				</Link>
				<div className="category__title">
					<h1 className="page-title">{t(`course.kind.${category}`)}</h1>
					<ArabicText size="md">{t(`course.glyph.${category}`)}</ArabicText>
				</div>
			</header>
			<CategoryCourses category={category} />
		</div>
	);
}
