import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";
import type { Choice, Question, Section } from "@/api/types";
import { ArabicText } from "@/components/ArabicText";
import { AudioPlayer } from "@/components/AudioPlayer";
import { Icon } from "@/components/Icon";
import { ProgressBar } from "@/components/ProgressBar";
import { QuizResult, type QuizResultData } from "@/components/QuizResult";
import { ErrorState, Loading } from "@/components/Status";
import { TopBar } from "@/components/TopBar";
import { type CourseProgressView, useCourseProgress } from "@/data/hooks";
import {
	loadCachedLearnerState,
	loadLearnerState,
	loadSection,
} from "@/data/repository";
import { localDate } from "@/learning/dates";
import type { PendingAttempt } from "@/learning/progress";
import { attemptOutcome } from "@/learning/progress";
import { audioChoices, showsTranslation } from "@/learning/questions";
import { scoreAnswers } from "@/learning/score";
import { prepareQuiz } from "@/learning/shuffle";
import { isArabic } from "@/lib/format";
import { logger } from "@/lib/logger";
import { useResource } from "@/lib/useResource";
import { newId } from "@/lib/uuid";
import { useOffline } from "@/offline/OfflineProvider";

type PromptKey =
	| "audio_to_text"
	| "audio_to_text_letter"
	| "text_to_audio"
	| "text_to_audio_letter"
	| "text_to_translation"
	| "text_to_translation_phrase"
	| "text_to_translation_verse"
	| "audio_to_translation"
	| "translation_to_audio"
	| "translation_to_text";

function promptKey(question: Question): PromptKey {
	const source = question.source.kind;
	switch (question.kind) {
		case "audio_to_text":
			return source === "letter" ? "audio_to_text_letter" : "audio_to_text";
		case "text_to_audio":
			return source === "letter" ? "text_to_audio_letter" : "text_to_audio";
		case "text_to_translation":
			return source === "phrase" || source === "verse"
				? `text_to_translation_${source}`
				: "text_to_translation";
		case "audio_to_translation":
			return "audio_to_translation";
		case "translation_to_audio":
		case "translation_to_text":
			return question.kind;
	}
}

/** The Arabic the question shows of its source. */
function sourceText({ source: element, sourceForm }: Question): string {
	switch (element.kind) {
		case "letter":
			return sourceForm ? element[sourceForm] : element.character;
		case "phrase":
		case "verse":
			return element.arabic;
		case "text":
			return element.body;
	}
}

function QuestionSource({ question }: { question: Question }) {
	const { source } = question;
	const playsAudio =
		question.kind === "audio_to_text" ||
		question.kind === "audio_to_translation";
	if (playsAudio && source.audio) {
		return (
			<div className="quiz-source quiz-source--audio">
				<AudioPlayer audio={source.audio} variant="hero" />
			</div>
		);
	}
	if (showsTranslation(question.kind) && "translation" in source) {
		return (
			<div className="card quiz-source">
				<p className="quiz-source__translation">{source.translation}</p>
			</div>
		);
	}
	return (
		<div className="card quiz-source">
			{question.kind === "text_to_translation" && source.audio ? (
				<AudioPlayer audio={source.audio} variant="button" />
			) : null}
			<ArabicText
				size={source.kind === "letter" ? "display" : "lg"}
				quran={source.kind === "verse"}
				as="p"
			>
				{sourceText(question)}
			</ArabicText>
		</div>
	);
}

type ChoiceState = "idle" | "selected" | "correct" | "wrong";

function choiceState(
	choice: Choice,
	selected: Choice | undefined,
	revealed: boolean,
): ChoiceState {
	if (revealed) {
		if (choice.correct) {
			return "correct";
		}
		return choice === selected ? "wrong" : "idle";
	}
	return choice === selected ? "selected" : "idle";
}

function ChoiceMark({ state }: { state: ChoiceState }) {
	if (state === "correct") {
		return <Icon name="check" tone="primary" />;
	}
	if (state === "wrong") {
		return <Icon name="close" tone="wrong" />;
	}
	return null;
}

interface ChoicesProps {
	question: Question;
	selected: Choice | undefined;
	revealed: boolean;
	onSelect: (choice: Choice) => void;
}

function Choices({ question, selected, revealed, onSelect }: ChoicesProps) {
	const { t } = useTranslation();
	if (audioChoices(question.kind)) {
		return (
			<ul className="choices">
				{question.choices.map((choice, index) => {
					const state = choiceState(choice, selected, revealed);
					const number = index + 1;
					return (
						<li key={choice.elementId ?? index} className="choices__audio">
							{choice.audio ? (
								<AudioPlayer
									audio={choice.audio}
									variant="button"
									label={t("quiz.listenChoice", { number })}
								/>
							) : null}
							<button
								type="button"
								className={`choice choice--${state}`}
								aria-pressed={
									state === "selected" || (revealed && choice === selected)
								}
								disabled={revealed}
								onClick={() => onSelect(choice)}
							>
								<span className="choice__label">
									{t("quiz.audioChoice", { number })}
								</span>
								<ChoiceMark state={state} />
							</button>
						</li>
					);
				})}
			</ul>
		);
	}
	const texts = question.choices.map((choice) => choice.text ?? "");
	const letters = texts.every((text) => isArabic(text) && text.length <= 3);
	return (
		<ul className={letters ? "choices choices--grid" : "choices"}>
			{question.choices.map((choice, index) => {
				const state = choiceState(choice, selected, revealed);
				const text = texts[index] ?? "";
				return (
					// biome-ignore lint/suspicious/noArrayIndexKey: choices carry no id, and their order is fixed for the attempt.
					<li key={index}>
						<button
							type="button"
							className={`choice choice--${state}`}
							aria-pressed={
								state === "selected" || (revealed && choice === selected)
							}
							disabled={revealed}
							onClick={() => onSelect(choice)}
						>
							{isArabic(text) ? (
								<ArabicText
									size={letters ? "lg" : "md"}
									className="choice__label"
								>
									{text}
								</ArabicText>
							) : (
								<span className="choice__label">{text}</span>
							)}
							<ChoiceMark state={state} />
						</button>
					</li>
				);
			})}
		</ul>
	);
}

function Feedback({
	question,
	selected,
	onContinue,
}: {
	question: Question;
	selected: Choice;
	onContinue: () => void;
}) {
	const { t } = useTranslation();
	const continueButton = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		continueButton.current?.focus();
	}, []);
	const correct = question.choices.find((c) => c.correct);
	const answer = audioChoices(question.kind)
		? t("quiz.audioChoice", {
				number: question.choices.indexOf(correct ?? selected) + 1,
			})
		: (correct?.text ?? "");
	const tone = selected.correct ? "correct" : "wrong";
	return (
		<div className="feedback-layer">
			<div className={`feedback feedback--${tone}`} role="status">
				<span className="feedback__mark">
					<Icon name={selected.correct ? "check" : "close"} size={40} />
				</span>
				<p className="feedback__title">
					{selected.correct ? t("quiz.correct") : t("quiz.wrong")}
				</p>
				{selected.correct ? null : (
					<p className="feedback__answer">
						{t("quiz.answer")}{" "}
						{isArabic(answer) ? (
							<ArabicText size="md">{answer}</ArabicText>
						) : (
							answer
						)}
					</p>
				)}
				<button
					ref={continueButton}
					type="button"
					className="button button--primary button--block"
					onClick={onContinue}
				>
					{t("quiz.continue")}
				</button>
			</div>
		</div>
	);
}

interface QuizRunnerProps {
	section: Section;
	progress: CourseProgressView;
	sectionNumber: number;
	onRetry: () => void;
}

function QuizRunner({
	section,
	progress,
	sectionNumber,
	onRetry,
}: QuizRunnerProps) {
	const { t } = useTranslation();
	const { submitAttempt } = useOffline();
	const [questions] = useState(() => prepareQuiz(section.questions));
	const [index, setIndex] = useState(0);
	const [answers, setAnswers] = useState<Choice[]>([]);
	const [selected, setSelected] = useState<Choice>();
	const [revealed, setRevealed] = useState(false);
	const [result, setResult] = useState<QuizResultData>();
	const [saveFailed, setSaveFailed] = useState(false);
	// Kept across retries: the server dedupes on the attempt id.
	const pendingAttempt = useRef<PendingAttempt | undefined>(undefined);
	const courseUrl = `/courses/${section.courseId}`;
	const question = questions[index];

	const finish = async (all: Choice[]) => {
		setSaveFailed(false);
		try {
			if (!pendingAttempt.current) {
				const now = new Date();
				pendingAttempt.current = {
					courseId: section.courseId,
					attempt: {
						id: newId(),
						sectionId: section.id,
						score: scoreAnswers(all),
						questionCount: questions.length,
						completedAt: now.toISOString(),
						localDate: localDate(now),
					},
				};
			}
			const pending = pendingAttempt.current;
			const { score } = pending.attempt;
			const before = await loadLearnerState().catch(loadCachedLearnerState);
			const outcome = attemptOutcome(
				before,
				pending,
				progress.course.sections.map((s) => s.id),
			);
			const sent = await submitAttempt(pending);
			logger.info("quiz.finished", {
				sectionId: section.id,
				score,
				questionCount: questions.length,
				sent,
			});
			setResult({ score, questionCount: questions.length, outcome, sent });
		} catch (error) {
			logger.error("quiz.finish_failed", {
				sectionId: section.id,
				error: String(error),
			});
			setSaveFailed(true);
		}
	};

	if (result) {
		return (
			<QuizResult
				result={result}
				progress={progress}
				sectionId={section.id}
				onRetry={onRetry}
			/>
		);
	}

	if (saveFailed) {
		return (
			<>
				<TopBar to={courseUrl} label={t("quiz.quit")} icon="close" />
				<div className="status" role="alert">
					<p className="status__message">{t("quiz.saveFailed")}</p>
					<button
						type="button"
						className="button button--primary"
						onClick={() => void finish(answers)}
					>
						{t("quiz.saveRetry")}
					</button>
				</div>
			</>
		);
	}

	if (!question) {
		return (
			<>
				<TopBar to={courseUrl} label={t("quiz.quit")} icon="close" />
				<p className="status status__message">{t("quiz.empty")}</p>
			</>
		);
	}

	const next = () => {
		if (!selected) {
			return;
		}
		const all = [...answers, selected];
		setAnswers(all);
		setSelected(undefined);
		setRevealed(false);
		if (index + 1 < questions.length) {
			setIndex(index + 1);
		} else {
			void finish(all);
		}
	};

	return (
		<div className="flow">
			<div className="flow__header">
				<TopBar to={courseUrl} label={t("quiz.quit")} icon="close">
					<ProgressBar value={index + 1} max={questions.length} size="md" />
					<span className="flow__step">
						{t("lesson.step", { current: index + 1, total: questions.length })}
					</span>
				</TopBar>
				<p className="flow__context">
					{t("quiz.context", {
						course: progress.course.title,
						section: sectionNumber,
					})}
				</p>
			</div>
			<main className="flow__body">
				<h1 className="flow__title">
					{t(`quiz.prompt.${promptKey(question)}`)}
				</h1>
				<QuestionSource key={question.id} question={question} />
				<Choices
					question={question}
					selected={selected}
					revealed={revealed}
					onSelect={setSelected}
				/>
			</main>
			<div className="flow__footer">
				<button
					type="button"
					className="button button--primary button--block"
					disabled={!selected || revealed}
					onClick={() => setRevealed(true)}
				>
					{t("quiz.validate")}
				</button>
			</div>
			{revealed && selected ? (
				<Feedback
					key={question.id}
					question={question}
					selected={selected}
					onContinue={next}
				/>
			) : null}
		</div>
	);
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
	return (
		<QuizRunner
			key={`${section.id}:${attempt}`}
			section={section}
			progress={progress.data}
			sectionNumber={sectionIndex + 1}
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
