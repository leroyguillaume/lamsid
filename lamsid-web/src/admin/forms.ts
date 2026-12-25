import type {
	ArabicVariant,
	ChoiceRequest,
	Course,
	CourseKind,
	CreateCourse,
	ElementKind,
	ElementRequest,
	LessonElement,
	LetterForm,
	Question,
	QuestionKind,
	QuestionRequest,
} from "@/api/types";
import { audioChoices, showsTranslation } from "@/learning/questions";
import { newId } from "@/lib/uuid";

/** What is wrong with a field, by the rule it breaks; the form words it. */
export type FieldProblem =
	| { rule: "required" }
	| { rule: "tooLong"; max: number }
	| { rule: "range"; min: number; max: number }
	| { rule: "oneCorrect" }
	| { rule: "needsAudio" }
	| { rule: "needsTranslation" }
	/** The API refused the value, for a rule the form does not check itself. */
	| { rule: "invalid" };

/** Problems keyed by the field's path in the request: `title`, `choices[1].text`. */
export type FieldProblems = Partial<Record<string, FieldProblem>>;

export function hasProblems(problems: FieldProblems): boolean {
	return Object.keys(problems).length > 0;
}

function checkText(
	value: string,
	max: number,
	optional = false,
): FieldProblem | undefined {
	const trimmed = value.trim();
	if (trimmed === "") {
		return optional ? undefined : { rule: "required" };
	}
	return trimmed.length > max ? { rule: "tooLong", max } : undefined;
}

function checkInteger(
	value: string,
	min: number,
	max: number,
): FieldProblem | undefined {
	if (value.trim() === "") {
		return { rule: "required" };
	}
	const number = Number(value);
	return Number.isInteger(number) && number >= min && number <= max
		? undefined
		: { rule: "range", min, max };
}

function collect(entries: [string, FieldProblem | undefined][]): FieldProblems {
	return Object.fromEntries(
		entries.filter((entry): entry is [string, FieldProblem] => !!entry[1]),
	);
}

export const TITLE_MAX = 200;

/** The title of a section or a lesson. */
export function validateTitle(title: string): FieldProblems {
	return collect([["title", checkText(title, TITLE_MAX)]]);
}

export interface CourseDraft {
	title: string;
	description: string;
	kind: CourseKind;
	/** Kept while the kind is `islam`, so that switching back restores it. */
	variant: ArabicVariant;
}

export const DESCRIPTION_MAX = 2000;

export function courseDraft(course?: Course): CourseDraft {
	return {
		title: course?.title ?? "",
		description: course?.description ?? "",
		kind: course?.kind ?? "arabic",
		variant: course?.variant ?? "literary",
	};
}

export function validateCourse(draft: CourseDraft): FieldProblems {
	return collect([
		["title", checkText(draft.title, TITLE_MAX)],
		["description", checkText(draft.description, DESCRIPTION_MAX, true)],
	]);
}

export function courseRequest(draft: CourseDraft): CreateCourse {
	return {
		title: draft.title.trim(),
		description: draft.description.trim(),
		kind: draft.kind,
		variant: draft.kind === "arabic" ? draft.variant : null,
	};
}

/** The element kinds a course of each kind may hold. */
export const ALLOWED_KINDS: Record<CourseKind, readonly ElementKind[]> = {
	arabic: ["letter", "phrase", "text"],
	islam: ["phrase", "verse", "text"],
};

/** Every field an element form edits, as typed: numbers stay text until sent. */
export interface ElementFields {
	character: string;
	name: string;
	isolated: string;
	initial: string;
	medial: string;
	final: string;
	arabic: string;
	translation: string;
	transliteration: string;
	surah: string;
	verse: string;
	body: string;
}

export type ElementField = keyof ElementFields;

export interface FieldSpec {
	name: ElementField;
	/** The catalog key of its label, when it is not the field's name. */
	label?: "warsh";
	max?: number;
	range?: readonly [number, number];
	optional?: boolean;
	arabic?: boolean;
	multiline?: boolean;
}

const LETTER_FORM = { max: 8, arabic: true } as const;

/** The fields of each kind, in the order the form shows them, with the contract's limits. */
export const ELEMENT_FIELDS: Record<ElementKind, readonly FieldSpec[]> = {
	letter: [
		{ name: "character", ...LETTER_FORM },
		{ name: "name", max: 50 },
		{ name: "isolated", ...LETTER_FORM },
		{ name: "initial", ...LETTER_FORM },
		{ name: "medial", ...LETTER_FORM },
		{ name: "final", ...LETTER_FORM },
	],
	phrase: [
		{ name: "arabic", max: 1000, arabic: true, multiline: true },
		{ name: "translation", max: 1000, multiline: true },
		{ name: "transliteration", max: 1000, optional: true },
	],
	verse: [
		{ name: "surah", range: [1, 114] },
		{ name: "verse", range: [1, 286] },
		{
			name: "arabic",
			label: "warsh",
			max: 5000,
			arabic: true,
			multiline: true,
		},
		{ name: "translation", max: 5000, multiline: true },
	],
	text: [{ name: "body", max: 5000, multiline: true }],
};

const EMPTY_FIELDS: ElementFields = {
	character: "",
	name: "",
	isolated: "",
	initial: "",
	medial: "",
	final: "",
	arabic: "",
	translation: "",
	transliteration: "",
	surah: "",
	verse: "",
	body: "",
};

export function elementFields(element?: LessonElement): ElementFields {
	switch (element?.kind) {
		case undefined:
			return EMPTY_FIELDS;
		case "letter":
			return {
				...EMPTY_FIELDS,
				character: element.character,
				name: element.name,
				isolated: element.isolated,
				initial: element.initial,
				medial: element.medial,
				final: element.final,
			};
		case "phrase":
			return {
				...EMPTY_FIELDS,
				arabic: element.arabic,
				translation: element.translation,
				transliteration: element.transliteration ?? "",
			};
		case "verse":
			return {
				...EMPTY_FIELDS,
				surah: String(element.surah),
				verse: String(element.verse),
				arabic: element.arabic,
				translation: element.translation,
			};
		case "text":
			return { ...EMPTY_FIELDS, body: element.body };
	}
}

export function validateElement(
	kind: ElementKind,
	fields: ElementFields,
): FieldProblems {
	return collect(
		ELEMENT_FIELDS[kind].map((spec) => [
			spec.name,
			spec.range
				? checkInteger(fields[spec.name], ...spec.range)
				: checkText(fields[spec.name], spec.max ?? 0, spec.optional),
		]),
	);
}

export function elementRequest(
	kind: ElementKind,
	fields: ElementFields,
): ElementRequest {
	const f = (name: ElementField) => fields[name].trim();
	switch (kind) {
		case "letter":
			return {
				kind,
				character: f("character"),
				name: f("name"),
				isolated: f("isolated"),
				initial: f("initial"),
				medial: f("medial"),
				final: f("final"),
			};
		case "phrase":
			return {
				kind,
				arabic: f("arabic"),
				translation: f("translation"),
				transliteration: f("transliteration") || null,
			};
		case "verse":
			return {
				kind,
				surah: Number(f("surah")),
				verse: Number(f("verse")),
				arabic: f("arabic"),
				translation: f("translation"),
			};
		case "text":
			return { kind, body: f("body") };
	}
}

/** One choice as the admin writes it: both a text and an element, of which the kind picks one. */
export interface ChoiceDraft {
	key: string;
	text: string;
	elementId: string;
	correct: boolean;
	/** The other wordings a list takes for the text, separated by commas. */
	accepted: string;
}

export interface QuestionDraft {
	kind: QuestionKind;
	sourceElementId: string;
	/** What a list asks. */
	prompt: string;
	/** The form shown of a letter, its character when empty. */
	sourceForm: LetterForm | "";
	choices: ChoiceDraft[];
}

export const CHOICES_MIN = 2;
const CHOICES_MAX = 6;
const LIST_MAX = 12;
const CHOICE_TEXT_MAX = 1000;
const PROMPT_MAX = 300;

export function choicesMax(kind: QuestionKind): number {
	return kind === "list" ? LIST_MAX : CHOICES_MAX;
}

export function emptyChoice(): ChoiceDraft {
	return {
		key: newId(),
		text: "",
		elementId: "",
		correct: false,
		accepted: "",
	};
}

export function questionDraft(question?: Question): QuestionDraft {
	if (!question) {
		return {
			kind: "audio_to_text",
			sourceElementId: "",
			prompt: "",
			sourceForm: "",
			choices: [emptyChoice(), emptyChoice()],
		};
	}
	return {
		kind: question.kind,
		sourceElementId: question.source?.id ?? "",
		prompt: question.prompt ?? "",
		sourceForm: question.sourceForm ?? "",
		choices: question.choices.map((choice) => ({
			key: newId(),
			text: choice.text ?? "",
			elementId: choice.elementId ?? "",
			correct: choice.correct,
			accepted: choice.accepted.join(", "),
		})),
	};
}

/** Whether the question plays its source's audio. */
export function playsSource(kind: QuestionKind): boolean {
	return kind === "audio_to_text" || kind === "audio_to_translation";
}

/** Whether the question can show one of its source's forms: a letter's, to match with an audio. */
export function showsForm(
	kind: QuestionKind,
	source: LessonElement | undefined,
): boolean {
	return kind === "text_to_audio" && source?.kind === "letter";
}

export function validateQuestion(
	draft: QuestionDraft,
	elements: ReadonlyMap<string, LessonElement>,
): FieldProblems {
	const hasAudio = (id: string) => !!elements.get(id)?.audio;
	const isList = draft.kind === "list";
	const max = choicesMax(draft.kind);
	const source = draft.sourceElementId;
	const correct = draft.choices.filter((choice) => choice.correct).length;
	return collect([
		["prompt", isList ? checkText(draft.prompt, PROMPT_MAX) : undefined],
		[
			"sourceElementId",
			isList
				? undefined
				: source === ""
					? { rule: "required" }
					: playsSource(draft.kind) && !hasAudio(source)
						? { rule: "needsAudio" }
						: showsTranslation(draft.kind) &&
								elements.get(source)?.kind === "letter"
							? { rule: "needsTranslation" }
							: undefined,
		],
		[
			"choices",
			draft.choices.length < CHOICES_MIN
				? { rule: "required" }
				: draft.choices.length > max
					? { rule: "range", min: CHOICES_MIN, max }
					: !isList && correct !== 1
						? { rule: "oneCorrect" }
						: undefined,
		],
		...draft.choices.map((choice, index): [string, FieldProblem | undefined] =>
			audioChoices(draft.kind)
				? [
						`choices[${index}].elementId`,
						choice.elementId === ""
							? { rule: "required" }
							: hasAudio(choice.elementId)
								? undefined
								: { rule: "needsAudio" },
					]
				: [`choices[${index}].text`, checkText(choice.text, CHOICE_TEXT_MAX)],
		),
	]);
}

export function questionRequest(draft: QuestionDraft): QuestionRequest {
	if (draft.kind === "list") {
		return {
			kind: draft.kind,
			prompt: draft.prompt.trim(),
			choices: draft.choices.map((choice) => ({
				correct: true,
				text: choice.text.trim(),
				accepted: choice.accepted
					.split(",")
					.map((wording) => wording.trim())
					.filter(Boolean),
			})),
		};
	}
	return {
		kind: draft.kind,
		sourceElementId: draft.sourceElementId,
		sourceForm: draft.sourceForm || null,
		choices: draft.choices.map(
			(choice): ChoiceRequest =>
				audioChoices(draft.kind)
					? { correct: choice.correct, elementId: choice.elementId }
					: { correct: choice.correct, text: choice.text.trim() },
		),
	};
}

export type ChoiceAction =
	| { type: "add"; max: number }
	| { type: "remove"; key: string }
	| { type: "text"; key: string; text: string }
	| { type: "accepted"; key: string; accepted: string }
	| { type: "element"; key: string; elementId: string }
	| { type: "correct"; key: string };

/** The choice editor: at least two choices, at most one marked correct. */
export function choicesReducer(
	choices: ChoiceDraft[],
	action: ChoiceAction,
): ChoiceDraft[] {
	switch (action.type) {
		case "add":
			return choices.length >= action.max
				? choices
				: [...choices, emptyChoice()];
		case "remove":
			return choices.length <= CHOICES_MIN
				? choices
				: choices.filter((choice) => choice.key !== action.key);
		case "text":
			return choices.map((choice) =>
				choice.key === action.key ? { ...choice, text: action.text } : choice,
			);
		case "accepted":
			return choices.map((choice) =>
				choice.key === action.key
					? { ...choice, accepted: action.accepted }
					: choice,
			);
		case "element":
			return choices.map((choice) =>
				choice.key === action.key
					? { ...choice, elementId: action.elementId }
					: choice,
			);
		case "correct":
			return choices.map((choice) => ({
				...choice,
				correct: choice.key === action.key,
			}));
	}
}

/** The list with the item at `index` moved one place up (`-1`) or down (`1`). */
export function move<T>(
	items: readonly T[],
	index: number,
	offset: -1 | 1,
): T[] {
	const target = index + offset;
	const moved = [...items];
	const item = moved[index];
	if (item === undefined || target < 0 || target >= moved.length) {
		return moved;
	}
	moved.splice(index, 1);
	moved.splice(target, 0, item);
	return moved;
}

/** Maps the fields an API `validation_failed` names onto problems the form can show. */
export function serverProblems(fields: readonly string[]): FieldProblems {
	return Object.fromEntries(
		fields.map((field) => [field, { rule: "invalid" } as const]),
	);
}

/** One line that names an element in a list or a picker. */
export function elementLabel(element: LessonElement): string {
	switch (element.kind) {
		case "letter":
			return `${element.character} · ${element.name}`;
		case "phrase":
			return `${element.arabic} · ${element.translation}`;
		case "verse":
			return `${element.surah}:${element.verse} · ${element.translation}`;
		case "text":
			return element.body;
	}
}

/** The largest audio file the API accepts: 10 MiB. */
export const AUDIO_MAX_BYTES = 10 * 1024 * 1024;

/** Why a picked file cannot be sent as an audio, if it cannot. */
export function audioFileProblem(
	file: Blob,
): "unsupported_media_type" | "payload_too_large" | undefined {
	if (!file.type.startsWith("audio/")) {
		return "unsupported_media_type";
	}
	return file.size > AUDIO_MAX_BYTES ? "payload_too_large" : undefined;
}
