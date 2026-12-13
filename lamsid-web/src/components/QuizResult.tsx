import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Icon } from "@/components/Icon";
import type { CourseProgressView } from "@/data/hooks";
import { localDate } from "@/learning/dates";
import { type AttemptOutcome, currentStreak } from "@/learning/progress";
import { isPassing, percent } from "@/learning/score";

export interface QuizResultData {
	score: number;
	questionCount: number;
	outcome: AttemptOutcome;
	/** Whether the server has recorded the attempt. */
	sent: boolean;
}

interface QuizResultProps {
	result: QuizResultData;
	progress: CourseProgressView;
	sectionId: string;
	onRetry: () => void;
}

/** Where to go after passing: the next section's first lesson, or its quiz. */
function nextSectionUrl(
	progress: CourseProgressView,
	sectionId: string,
): string | undefined {
	const sections = progress.course.sections;
	const next = sections[sections.findIndex((s) => s.id === sectionId) + 1];
	if (!next) {
		return undefined;
	}
	const firstLesson = next.lessons[0];
	return firstLesson
		? `/lessons/${firstLesson.id}`
		: `/sections/${next.id}/quiz`;
}

export function QuizResult({
	result,
	progress,
	sectionId,
	onRetry,
}: QuizResultProps) {
	const { t } = useTranslation();
	const { score, questionCount, outcome, sent } = result;
	const passed = isPassing(score, questionCount);
	const ratio = percent(score, questionCount);
	const streak = currentStreak(outcome.streak, localDate(new Date()));
	const courseUrl = `/courses/${progress.course.id}`;
	const next = passed ? nextSectionUrl(progress, sectionId) : undefined;
	const sectionNumbers = new Map(
		progress.course.sections.map((s, i) => [s.id, i + 1]),
	);

	return (
		<main className="result">
			<div
				className="result__ring"
				style={{ "--ratio": `${ratio}%` } as CSSProperties}
			>
				<div className="result__ring-inner">
					<span className="result__percent">
						{t("result.percent", { percent: ratio })}
					</span>
					<span className="muted">
						{t("result.score", { score, total: questionCount })}
					</span>
				</div>
			</div>
			<div className="result__heading">
				<h1 className="page-title">
					{t(passed ? "result.passed" : "result.failed")}
				</h1>
				<p className="muted">{t("result.threshold")}</p>
			</div>
			<div className="stat-row">
				<div className="card stat">
					<p className="stat__value">
						<Icon name="star" />
						{t("result.xpGained", { xp: outcome.xpGained })}
					</p>
					<p className="stat__caption">
						{t("result.xpTotal", { xp: outcome.xpTotal })}
					</p>
				</div>
				<div className="card stat">
					<p className="stat__value">
						<Icon name="flame" />
						{t("result.streakDays", { count: streak })}
					</p>
					<p className="stat__caption">{t("result.streakCaption")}</p>
				</div>
			</div>
			{outcome.newBadges.map((badge) => (
				<div key={badge} className="card badge-award">
					<span className="badge-icon badge-icon--new">
						<Icon name="star" size={26} />
					</span>
					<div>
						<p className="badge-award__label">{t("result.newBadge")}</p>
						<p className="badge-award__name">{t(`badges.${badge}`)}</p>
					</div>
				</div>
			))}
			{outcome.unlockedSectionIds.map((id) => (
				<p key={id} className="result__unlocked">
					<Icon name="unlock" />
					{t("result.sectionUnlocked", { number: sectionNumbers.get(id) })}
				</p>
			))}
			<div className="result__actions">
				{sent ? null : (
					<p className="muted result__pending">
						<Icon name="offline" size={18} />
						{t("result.pending")}
					</p>
				)}
				{next ? (
					<Link to={next} className="button button--primary button--block">
						{t("result.nextSection")}
					</Link>
				) : null}
				{passed ? null : (
					<button
						type="button"
						className="button button--primary button--block"
						onClick={onRetry}
					>
						{t("result.retry")}
					</button>
				)}
				<Link to={courseUrl} className="button button--ghost button--block">
					{t("result.backToCourse")}
				</Link>
			</div>
		</main>
	);
}
