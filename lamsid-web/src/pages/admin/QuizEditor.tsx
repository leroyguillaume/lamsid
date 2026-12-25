import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import {
	createQuestion,
	deleteQuestion,
	getCoursePackage,
	getSection,
	orderQuestions,
	updateQuestion,
} from "@/admin/api";
import { elementLabel, move } from "@/admin/forms";
import { useAction } from "@/admin/useAction";
import type { LessonElement, Question } from "@/api/types";
import { DeleteButton, MoveButtons } from "@/components/admin/Controls";
import { ElementSummary } from "@/components/admin/ElementSummary";
import { FormError } from "@/components/admin/Fields";
import {
	type ElementGroup,
	QuestionForm,
} from "@/components/admin/QuestionForm";
import { Icon } from "@/components/Icon";
import { ErrorState, Loading } from "@/components/Status";
import { useResource } from "@/lib/useResource";
import { useEditor } from "@/pages/admin/CourseEditorPage";

/** The correct choice: its text, or the element whose audio it is; every answer of a list. */
function correctLabel(
	question: Question,
	elements: ReadonlyMap<string, LessonElement>,
): string {
	if (question.kind === "list") {
		return question.choices.map((choice) => choice.text).join(" · ");
	}
	const correct = question.choices.find((choice) => choice.correct);
	const element = elements.get(correct?.elementId ?? "");
	return correct?.text ?? (element ? elementLabel(element) : "");
}

/** A section's quiz: its questions in order, each written by hand. */
export function QuizEditor() {
	const { t } = useTranslation();
	const { course, reload: reloadCourse } = useEditor();
	const { sectionId = "" } = useParams();
	const load = useCallback(async () => {
		const [section, pkg] = await Promise.all([
			getSection(sectionId),
			getCoursePackage(course.id),
		]);
		const groups: ElementGroup[] = pkg.sections.flatMap((s) =>
			s.lessons.map((lesson) => ({
				lesson: `${s.title} · ${lesson.title}`,
				elements: lesson.elements,
			})),
		);
		const elements = new Map<string, LessonElement>(
			groups.flatMap((group) => group.elements.map((e) => [e.id, e])),
		);
		return { section, groups, elements };
	}, [sectionId, course.id]);
	const quiz = useResource(load, sectionId);
	const [openId, setOpenId] = useState<string>();
	const [adding, setAdding] = useState(false);
	const reorder = useAction();

	if (quiz.status === "loading") {
		return <Loading />;
	}
	if (quiz.status === "error") {
		return <ErrorState error={quiz.error} onRetry={quiz.reload} />;
	}
	const { section, groups, elements } = quiz.data;
	const number = course.sections.findIndex((s) => s.id === section.id) + 1;
	const ids = section.questions.map((question) => question.id);
	const changed = () => {
		quiz.reload();
		reloadCourse();
	};
	const hasSources = [...elements.values()].some((e) => e.kind !== "text");

	return (
		<>
			<div className="pane-heading">
				<Link
					to={`/admin/courses/${course.id}/sections/${section.id}`}
					className="icon-button"
					aria-label={t("common.back")}
				>
					<Icon name="back" size={22} />
				</Link>
				<div>
					<p className="muted">
						{t("admin.quiz.context", { number, title: section.title })}
					</p>
					<h2 className="pane-heading__title">{t("admin.quiz.title")}</h2>
				</div>
			</div>
			{section.questions.length === 0 && !adding ? (
				<p className="empty">{t("admin.quiz.empty")}</p>
			) : null}
			<ol className="card-list">
				{section.questions.map((question, index) => {
					const name = t("admin.quiz.name", { number: index + 1 });
					const open = openId === question.id;
					return (
						<li key={question.id} className="card element-card">
							<div className="element-card__head">
								<span className="element-card__number">{name}</span>
								<span className="chip chip--green">
									{t(`admin.quiz.kinds.${question.kind}`)}
								</span>
								{question.sourceForm ? (
									<span className="chip chip--muted">
										{t(`lesson.forms.${question.sourceForm}`)}
									</span>
								) : null}
								<span className="element-card__summary">
									{question.source ? (
										<ElementSummary element={question.source} />
									) : (
										question.prompt
									)}
								</span>
								<span className="element-card__answer" dir="auto">
									{correctLabel(question, elements)}
								</span>
								<div className="element-card__actions">
									<MoveButtons
										name={name}
										index={index}
										count={ids.length}
										disabled={reorder.busy}
										onMove={(offset) =>
											void reorder.run(async () => {
												await orderQuestions(
													section.id,
													move(ids, index, offset),
												);
												quiz.reload();
											})
										}
									/>
									<button
										type="button"
										className="icon-button"
										aria-label={`${t(open ? "admin.close" : "admin.edit")} : ${name}`}
										aria-expanded={open}
										onClick={() => setOpenId(open ? undefined : question.id)}
									>
										<Icon name={open ? "close" : "edit"} />
									</button>
									<DeleteButton
										name={name}
										onDelete={async () => {
											await deleteQuestion(question.id);
											changed();
										}}
									/>
								</div>
							</div>
							{open ? (
								<QuestionForm
									question={question}
									groups={groups}
									elements={elements}
									onSubmit={async (request) => {
										await updateQuestion(question.id, request);
										quiz.reload();
									}}
								/>
							) : null}
						</li>
					);
				})}
			</ol>
			<FormError message={reorder.message} />
			{adding ? (
				<div className="card element-card">
					<QuestionForm
						groups={groups}
						elements={elements}
						onCancel={() => setAdding(false)}
						onSubmit={async (request) => {
							await createQuestion(section.id, request);
							setAdding(false);
							changed();
						}}
					/>
				</div>
			) : hasSources ? (
				<div className="add-bar">
					<button
						type="button"
						className="button button--secondary"
						onClick={() => setAdding(true)}
					>
						<Icon name="plus" />
						{t("admin.quiz.add")}
					</button>
				</div>
			) : (
				<p className="empty">{t("admin.quiz.noElements")}</p>
			)}
		</>
	);
}
