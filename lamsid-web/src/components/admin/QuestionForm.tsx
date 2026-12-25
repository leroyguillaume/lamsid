import { type FormEvent, useId, useReducer, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	CHOICES_MIN,
	choicesMax,
	choicesReducer,
	elementLabel,
	hasProblems,
	type QuestionDraft,
	questionDraft,
	questionRequest,
	showsForm,
	validateQuestion,
} from "@/admin/forms";
import { problemText } from "@/admin/problems";
import { useAction } from "@/admin/useAction";
import type {
	LessonElement,
	LetterForm,
	Question,
	QuestionKind,
	QuestionRequest,
} from "@/api/types";
import { AudioPlayer } from "@/components/AudioPlayer";
import { FormError, TextField } from "@/components/admin/Fields";
import { Icon } from "@/components/Icon";
import { audioChoices } from "@/learning/questions";

const KINDS: readonly QuestionKind[] = [
	"audio_to_text",
	"text_to_audio",
	"text_to_translation",
	"audio_to_translation",
	"translation_to_audio",
	"translation_to_text",
	"list",
];

const FORMS: readonly LetterForm[] = ["initial", "medial", "final"];

/** The elements of a lesson of the course, to pick a source or an audio among. */
export interface ElementGroup {
	lesson: string;
	elements: LessonElement[];
}

interface ElementSelectProps {
	label: string;
	value: string;
	groups: readonly ElementGroup[];
	/** Whether an element can be picked. */
	accepts: (element: LessonElement) => boolean;
	problem: string | undefined;
	onChange: (elementId: string) => void;
}

function ElementSelect({
	label,
	value,
	groups,
	accepts,
	problem,
	onChange,
}: ElementSelectProps) {
	const { t } = useTranslation();
	const id = useId();
	const errorId = useId();
	return (
		<div className="field">
			<label htmlFor={id}>{label}</label>
			<select
				id={id}
				value={value}
				aria-invalid={problem ? true : undefined}
				aria-describedby={problem ? errorId : undefined}
				onChange={(event) => onChange(event.target.value)}
			>
				<option value="">{t("admin.quiz.pickElement")}</option>
				{groups.map((group) => {
					const options = group.elements.filter(accepts);
					return options.length === 0 ? null : (
						<optgroup key={group.lesson} label={group.lesson}>
							{options.map((element) => (
								<option key={element.id} value={element.id}>
									{elementLabel(element)}
								</option>
							))}
						</optgroup>
					);
				})}
			</select>
			{problem ? (
				<span id={errorId} className="field__error">
					{problem}
				</span>
			) : null}
		</div>
	);
}

interface QuestionFormProps {
	question?: Question;
	groups: readonly ElementGroup[];
	elements: ReadonlyMap<string, LessonElement>;
	onSubmit: (request: QuestionRequest) => Promise<unknown>;
	onCancel?: () => void;
}

/** A question written by hand: its kind, its source element, and its choices, exactly one correct. */
export function QuestionForm({
	question,
	groups,
	elements,
	onSubmit,
	onCancel,
}: QuestionFormProps) {
	const { t } = useTranslation();
	const kindId = useId();
	const formId = useId();
	const correctName = useId();
	const [initial] = useState(() => questionDraft(question));
	const [kind, setKind] = useState(initial.kind);
	const [sourceElementId, setSource] = useState(initial.sourceElementId);
	const [prompt, setPrompt] = useState(initial.prompt);
	const [sourceForm, setSourceForm] = useState(initial.sourceForm);
	const [choices, dispatch] = useReducer(choicesReducer, initial.choices);
	const [checked, setChecked] = useState(false);
	const [saved, setSaved] = useState(false);
	const { busy, message, fieldProblems, run } = useAction();
	const source = elements.get(sourceElementId);
	const isList = kind === "list";
	const formShown = showsForm(kind, source);
	const draft: QuestionDraft = {
		kind,
		sourceElementId,
		prompt,
		sourceForm: formShown ? sourceForm : "",
		choices,
	};
	const problems = {
		...fieldProblems,
		...(checked ? validateQuestion(draft, elements) : {}),
	};
	const text = (key: string) => {
		const problem = problems[key];
		return problem ? problemText(t, problem) : undefined;
	};
	const touched = () => setSaved(false);

	const submit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		setChecked(true);
		if (hasProblems(validateQuestion(draft, elements))) {
			return;
		}
		const done = await run(async () => {
			await onSubmit(questionRequest(draft));
			return true;
		});
		setSaved(done === true);
	};

	return (
		<form className="form" onSubmit={submit} noValidate>
			<div className="question-head">
				<div className="field">
					<label htmlFor={kindId}>{t("admin.quiz.kind")}</label>
					<select
						id={kindId}
						value={kind}
						onChange={(event) => {
							const next = KINDS.find((k) => k === event.target.value);
							if (next) {
								setKind(next);
								touched();
							}
						}}
					>
						{KINDS.map((value) => (
							<option key={value} value={value}>
								{t(`admin.quiz.kinds.${value}`)}
							</option>
						))}
					</select>
				</div>
				{isList ? (
					<TextField
						label={t("admin.quiz.prompt")}
						value={prompt}
						problem={problems.prompt}
						onChange={(value) => {
							setPrompt(value);
							touched();
						}}
					/>
				) : (
					<div className="question-head__source">
						<ElementSelect
							label={t("admin.quiz.source")}
							value={sourceElementId}
							groups={groups}
							accepts={(element) => element.kind !== "text"}
							problem={text("sourceElementId")}
							onChange={(id) => {
								setSource(id);
								touched();
							}}
						/>
						{source?.audio ? (
							<AudioPlayer
								audio={source.audio}
								variant="button"
								label={t("common.listen")}
							/>
						) : null}
					</div>
				)}
				{formShown ? (
					<div className="field">
						<label htmlFor={formId}>{t("admin.quiz.form")}</label>
						<select
							id={formId}
							value={sourceForm}
							onChange={(event) => {
								setSourceForm(
									FORMS.find((form) => form === event.target.value) ?? "",
								);
								touched();
							}}
						>
							<option value="">{t("lesson.forms.isolated")}</option>
							{FORMS.map((form) => (
								<option key={form} value={form}>
									{t(`lesson.forms.${form}`)}
								</option>
							))}
						</select>
					</div>
				) : null}
			</div>
			<fieldset className="choices-editor">
				<legend className="choices-editor__legend">
					{t(isList ? "admin.quiz.answers" : "admin.quiz.choices")}
				</legend>
				{text("choices") ? (
					<p className="field__error">{text("choices")}</p>
				) : null}
				<ol className="choices-editor__list">
					{choices.map((choice, index) => {
						const number = index + 1;
						const picked = elements.get(choice.elementId);
						return (
							<li
								key={choice.key}
								className={
									choice.correct && !isList
										? "choice-row choice-row--correct"
										: "choice-row"
								}
							>
								{isList ? null : (
									<label className="choice-row__correct">
										<input
											type="radio"
											name={correctName}
											checked={choice.correct}
											aria-label={t("admin.quiz.correctChoice", { number })}
											onChange={() => {
												dispatch({ type: "correct", key: choice.key });
												touched();
											}}
										/>
										<span aria-hidden="true">{t("admin.quiz.correct")}</span>
									</label>
								)}
								{audioChoices(kind) ? (
									<div className="choice-row__audio">
										<ElementSelect
											label={t("admin.quiz.choice", { number })}
											value={choice.elementId}
											groups={groups}
											accepts={(element) => !!element.audio}
											problem={text(`choices[${index}].elementId`)}
											onChange={(elementId) => {
												dispatch({
													type: "element",
													key: choice.key,
													elementId,
												});
												touched();
											}}
										/>
										{picked?.audio ? (
											<AudioPlayer
												audio={picked.audio}
												variant="button"
												label={t("common.listen")}
											/>
										) : null}
									</div>
								) : (
									<TextField
										label={t("admin.quiz.choice", { number })}
										value={choice.text}
										problem={problems[`choices[${index}].text`]}
										arabic={
											kind === "audio_to_text" || kind === "translation_to_text"
										}
										className="choice-row__text"
										onChange={(value) => {
											dispatch({ type: "text", key: choice.key, text: value });
											touched();
										}}
									/>
								)}
								{isList ? (
									<TextField
										label={t("admin.quiz.accepted", { number })}
										value={choice.accepted}
										problem={undefined}
										className="choice-row__text"
										onChange={(accepted) => {
											dispatch({
												type: "accepted",
												key: choice.key,
												accepted,
											});
											touched();
										}}
									/>
								) : null}
								<button
									type="button"
									className="icon-button"
									aria-label={t("admin.quiz.removeChoice", { number })}
									disabled={choices.length <= CHOICES_MIN}
									onClick={() => {
										dispatch({ type: "remove", key: choice.key });
										touched();
									}}
								>
									<Icon name="trash" />
								</button>
							</li>
						);
					})}
				</ol>
				<button
					type="button"
					className="button button--ghost button--small"
					disabled={choices.length >= choicesMax(kind)}
					onClick={() => {
						dispatch({ type: "add", max: choicesMax(kind) });
						touched();
					}}
				>
					<Icon name="plus" />
					{t("admin.quiz.addChoice")}
				</button>
			</fieldset>
			<FormError message={message} />
			<div className="form__actions">
				{saved ? (
					<span className="form__saved" role="status">
						{t("admin.saved")}
					</span>
				) : null}
				{onCancel ? (
					<button
						type="button"
						className="button button--ghost button--small"
						onClick={onCancel}
					>
						{t("admin.cancel")}
					</button>
				) : null}
				<button
					type="submit"
					className="button button--primary button--small"
					disabled={busy}
				>
					{t("admin.save")}
				</button>
			</div>
		</form>
	);
}
