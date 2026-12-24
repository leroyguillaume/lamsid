import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { ArabicText } from "@/components/ArabicText";
import { Icon } from "@/components/Icon";
import { ErrorState, Loading } from "@/components/Status";
import { type CatalogueCourse, useCatalogue } from "@/data/hooks";
import { CATEGORIES, type Category } from "@/learning/category";
import { localDate } from "@/learning/dates";
import { currentStreak, localGamification } from "@/learning/progress";

function CategoryDoor({
	category,
	courses,
}: {
	category: Category;
	courses: readonly CatalogueCourse[];
}) {
	const { t } = useTranslation();
	const inProgress = courses.filter((c) => c.enrollment && !c.completed).length;
	return (
		<li>
			<Link
				to={`/categories/${category}`}
				className={`category-door category--${category}`}
			>
				<div className="category-door__body">
					<h2 className="category-door__title">
						{t(`course.kind.${category}`)}
					</h2>
					<p>{t(`catalogue.about.${category}`)}</p>
					<p className="category-door__count">
						{t("catalogue.courseCount", { count: courses.length })}
						{inProgress > 0
							? ` · ${t("catalogue.inProgressCount", { count: inProgress })}`
							: null}
					</p>
				</div>
				<ArabicText size="lg">{t(`course.glyph.${category}`)}</ArabicText>
			</Link>
		</li>
	);
}

export function CataloguePage() {
	const { t } = useTranslation();
	const catalogue = useCatalogue();

	if (catalogue.status === "loading") {
		return <Loading />;
	}
	if (catalogue.status === "error") {
		return <ErrorState error={catalogue.error} onRetry={catalogue.reload} />;
	}

	const { learner, courses } = catalogue.data;
	const gamification = localGamification(learner);
	const streak = currentStreak(gamification.streak, localDate(new Date()));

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
			<main className="page page--fill">
				<ul className="category-doors">
					{CATEGORIES.map((category) => (
						<CategoryDoor
							key={category}
							category={category}
							courses={courses.filter((c) => c.category === category)}
						/>
					))}
				</ul>
			</main>
		</>
	);
}
