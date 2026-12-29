import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";
import { QuizRunner } from "@/components/QuizRunner";
import { ErrorState, Loading } from "@/components/Status";
import { TopBar } from "@/components/TopBar";
import { loadDailyQuiz } from "@/data/repository";
import { type Category, isCategory } from "@/learning/category";
import { useResource } from "@/lib/useResource";
import { NotFoundPage } from "@/pages/NotFoundPage";

/** One draw of the category's daily quiz, and the attempt at it. */
function DailyQuiz({
	category,
	onRetry,
}: {
	category: Category;
	onRetry: () => void;
}) {
	const { t } = useTranslation();
	const quiz = useResource(
		useCallback(() => loadDailyQuiz(category), [category]),
	);
	const exit = {
		to: `/categories/${category}`,
		label: t("result.backToCategory"),
	};
	if (quiz.status === "loading") {
		return <Loading />;
	}
	if (quiz.status === "error") {
		return (
			<>
				<TopBar to={exit.to} label={t("common.back")} />
				<ErrorState
					error={quiz.error}
					onRetry={quiz.reload}
					offlineMessage={t("errors.offlineNotDownloaded")}
				/>
			</>
		);
	}
	return (
		<QuizRunner
			questions={quiz.data}
			context={t("quiz.dailyContext", {
				category: t(`course.kind.${category}`),
			})}
			exit={exit}
			createAttempt={(finished) => ({ attempt: { ...finished, category } })}
			onRetry={onRetry}
		/>
	);
}

/** The daily quiz of a category: each attempt draws its questions anew. */
export function DailyQuizPage() {
	const { category } = useParams();
	const [attempt, setAttempt] = useState(0);
	if (!isCategory(category)) {
		return <NotFoundPage />;
	}
	return (
		<DailyQuiz
			key={`${category}:${attempt}`}
			category={category}
			onRetry={() => setAttempt((n) => n + 1)}
		/>
	);
}
