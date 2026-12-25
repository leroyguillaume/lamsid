import i18n from "i18next";
import { describe, expect, it } from "vitest";
import {
	AUDIO_MAX_BYTES,
	audioFileProblem,
	type ChoiceDraft,
	choicesReducer,
	courseDraft,
	courseRequest,
	elementFields,
	elementRequest,
	move,
	type QuestionDraft,
	questionRequest,
	validateCourse,
	validateElement,
	validateQuestion,
	validateTitle,
} from "@/admin/forms";
import { errorMessage } from "@/admin/problems";
import { recordingExtension } from "@/admin/useRecorder";
import { ApiError, OfflineError } from "@/api/client";
import openapi from "@/api/openapi.json";
import { fr } from "@/i18n/fr";
import { letter, phrase, text } from "@/test/fixtures";

function choice(patch: Partial<ChoiceDraft> = {}): ChoiceDraft {
	return {
		key: crypto.randomUUID(),
		text: "",
		elementId: "",
		accepted: "",
		correct: false,
		...patch,
	};
}

describe("course form", () => {
	it("requires a title and bounds the description", () => {
		expect(validateCourse({ ...courseDraft(), title: "  " })).toEqual({
			title: { rule: "required" },
		});
		expect(
			validateCourse({
				...courseDraft(),
				title: "Darija",
				description: "x".repeat(2001),
			}),
		).toEqual({ description: { rule: "tooLong", max: 2000 } });
	});

	it("sends a variant for an arabic course only", () => {
		const draft = {
			...courseDraft(),
			title: " Darija ",
			kind: "arabic" as const,
			variant: "darija" as const,
		};
		expect(courseRequest(draft)).toEqual({
			title: "Darija",
			description: "",
			kind: "arabic",
			variant: "darija",
		});
		expect(courseRequest({ ...draft, kind: "islam" }).variant).toBeNull();
	});

	it("bounds a section's or a lesson's title", () => {
		expect(validateTitle("x".repeat(201))).toEqual({
			title: { rule: "tooLong", max: 200 },
		});
		expect(validateTitle("Saluer")).toEqual({});
	});
});

describe("element form", () => {
	it("checks every field of a letter, its forms included", () => {
		const fields = { ...elementFields(), character: "ب", name: "Bā’" };
		expect(Object.keys(validateElement("letter", fields))).toEqual([
			"isolated",
			"initial",
			"medial",
			"final",
		]);
	});

	it("keeps verse numbers within the Quran", () => {
		const fields = {
			...elementFields(),
			surah: "115",
			verse: "1.5",
			arabic: "ٱلْحَمْدُ لِلَّهِ",
			translation: "Louange à Allah",
		};
		expect(validateElement("verse", fields)).toEqual({
			surah: { rule: "range", min: 1, max: 114 },
			verse: { rule: "range", min: 1, max: 286 },
		});
		expect(
			elementRequest("verse", { ...fields, surah: "1", verse: "2" }),
		).toEqual({
			kind: "verse",
			surah: 1,
			verse: 2,
			arabic: "ٱلْحَمْدُ لِلَّهِ",
			translation: "Louange à Allah",
		});
	});

	it("sends an empty transliteration as null", () => {
		const element = phrase("lesson", "صَحَّا", "Merci");
		const fields = elementFields(element);
		expect(validateElement("phrase", fields)).toEqual({});
		expect(elementRequest("phrase", fields)).toEqual({
			kind: "phrase",
			arabic: "صَحَّا",
			translation: "Merci",
			transliteration: null,
		});
	});
});

describe("choice editor", () => {
	it("keeps between two and six choices", () => {
		const two = [choice(), choice()];
		expect(
			choicesReducer(two, { type: "remove", key: two[0]?.key ?? "" }),
		).toBe(two);
		let choices = two;
		for (let i = 0; i < 6; i += 1) {
			choices = choicesReducer(choices, { type: "add", max: 6 });
		}
		expect(choices).toHaveLength(6);
	});

	it("marks exactly one choice correct", () => {
		const choices = [choice({ correct: true }), choice(), choice()];
		const next = choicesReducer(choices, {
			type: "correct",
			key: choices[2]?.key ?? "",
		});
		expect(next.map((c) => c.correct)).toEqual([false, false, true]);
	});

	it("edits a choice's text and element", () => {
		const choices = [choice(), choice()];
		const key = choices[1]?.key ?? "";
		const edited = choicesReducer(
			choicesReducer(choices, { type: "text", key, text: "Merci" }),
			{ type: "element", key, elementId: "e1" },
		);
		expect(edited[1]).toMatchObject({ text: "Merci", elementId: "e1" });
		expect(edited[0]).toEqual(choices[0]);
	});
});

describe("question form", () => {
	const voiced = phrase("lesson", "صَحَّا", "Merci");
	const silent = {
		...phrase("lesson", "وَاشْ رَاكْ؟", "Comment vas-tu ?"),
		audio: null,
	};
	const paragraph = text("lesson", "Un paragraphe");
	const elements = new Map([voiced, silent, paragraph].map((e) => [e.id, e]));

	it("asks for a source, an audio when the question plays it, and one correct choice", () => {
		const draft: QuestionDraft = {
			kind: "audio_to_translation",
			sourceElementId: silent.id,
			prompt: "",
			sourceForm: "",
			choices: [choice({ text: "Merci" }), choice({ text: "Bonjour" })],
		};
		expect(validateQuestion(draft, elements)).toEqual({
			sourceElementId: { rule: "needsAudio" },
			choices: { rule: "oneCorrect" },
		});
		expect(
			validateQuestion({ ...draft, sourceElementId: "" }, elements)
				.sourceElementId,
		).toEqual({ rule: "required" });
	});

	it("checks text choices for a translation question", () => {
		const draft: QuestionDraft = {
			kind: "text_to_translation",
			sourceElementId: silent.id,
			prompt: "",
			sourceForm: "",
			choices: [choice({ text: "Comment vas-tu ?", correct: true }), choice()],
		};
		expect(validateQuestion(draft, elements)).toEqual({
			"choices[1].text": { rule: "required" },
		});
	});

	it("takes audios of elements as the choices of a text-to-audio question", () => {
		const draft: QuestionDraft = {
			kind: "text_to_audio",
			sourceElementId: voiced.id,
			prompt: "",
			sourceForm: "",
			choices: [
				choice({ elementId: voiced.id, correct: true, text: "ignored" }),
				choice({ elementId: silent.id }),
			],
		};
		expect(validateQuestion(draft, elements)).toEqual({
			"choices[1].elementId": { rule: "needsAudio" },
		});
		expect(questionRequest(draft).choices).toEqual([
			{ correct: true, elementId: voiced.id },
			{ correct: false, elementId: silent.id },
		]);
	});

	it("refuses a letter as the source of a translation-to-audio question", () => {
		const alif = letter("lesson", "ا", "Alif");
		const draft: QuestionDraft = {
			kind: "translation_to_audio",
			sourceElementId: alif.id,
			prompt: "",
			sourceForm: "",
			choices: [
				choice({ elementId: alif.id, correct: true }),
				choice({ elementId: voiced.id }),
			],
		};

		const problems = validateQuestion(
			draft,
			new Map([...elements, [alif.id, alif]]),
		);

		expect(problems).toEqual({ sourceElementId: { rule: "needsTranslation" } });
	});

	it("asks a list for a prompt instead of a source", () => {
		const draft: QuestionDraft = {
			kind: "list",
			sourceElementId: "",
			prompt: " ",
			sourceForm: "",
			choices: [choice({ text: "Prière" }), choice({ text: "Aumône" })],
		};

		const problems = validateQuestion(draft, elements);

		expect(problems).toEqual({ prompt: { rule: "required" } });
	});

	it("sends a list's answers, all correct, with their other wordings", () => {
		const draft: QuestionDraft = {
			kind: "list",
			sourceElementId: "stale",
			prompt: "Cite deux piliers",
			sourceForm: "",
			choices: [
				choice({ text: "Prière", accepted: "salat, , la prière " }),
				choice({ text: "Aumône" }),
			],
		};

		const request = questionRequest(draft);

		expect(request).toEqual({
			kind: "list",
			prompt: "Cite deux piliers",
			choices: [
				{ text: "Prière", correct: true, accepted: ["salat", "la prière"] },
				{ text: "Aumône", correct: true, accepted: [] },
			],
		});
	});

	it("sends trimmed texts for the other kinds", () => {
		const draft: QuestionDraft = {
			kind: "audio_to_text",
			sourceElementId: voiced.id,
			prompt: "",
			sourceForm: "",
			choices: [
				choice({ text: " صَحَّا ", correct: true, elementId: "stale" }),
				choice({ text: "سَلَام" }),
			],
		};
		expect(validateQuestion(draft, elements)).toEqual({});
		expect(questionRequest(draft)).toEqual({
			kind: "audio_to_text",
			sourceElementId: voiced.id,
			sourceForm: null,
			choices: [
				{ correct: true, text: "صَحَّا" },
				{ correct: false, text: "سَلَام" },
			],
		});
	});
});

describe("reordering", () => {
	it("moves an item one place, and leaves the ends alone", () => {
		expect(move(["a", "b", "c"], 2, -1)).toEqual(["a", "c", "b"]);
		expect(move(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
		expect(move(["a", "b", "c"], 0, -1)).toEqual(["a", "b", "c"]);
		expect(move(["a", "b", "c"], 2, 1)).toEqual(["a", "b", "c"]);
	});
});

describe("audio files", () => {
	it("accepts audio up to 10 MiB", () => {
		expect(audioFileProblem(new Blob(["x"], { type: "audio/mpeg" }))).toBe(
			undefined,
		);
		expect(audioFileProblem(new Blob(["x"], { type: "image/png" }))).toBe(
			"unsupported_media_type",
		);
		const large = new Blob([new Uint8Array(AUDIO_MAX_BYTES + 1)], {
			type: "audio/wav",
		});
		expect(audioFileProblem(large)).toBe("payload_too_large");
	});

	it("names a recording after its media type", () => {
		expect(recordingExtension("audio/webm;codecs=opus")).toBe("webm");
		expect(recordingExtension("audio/mp4")).toBe("mp4");
		expect(recordingExtension("")).toBe("webm");
	});
});

describe("API problems", () => {
	it("has a French message for every problem code of the contract", () => {
		const codes = openapi.components.schemas.ProblemCode.enum;
		expect(Object.keys(fr.problems).sort()).toEqual([...codes].sort());
	});

	it("words a failure by its code, unless the screen says better", () => {
		const t = i18n.t.bind(i18n);
		expect(errorMessage(t, new ApiError(409, "element_in_use"))).toBe(
			fr.problems.element_in_use,
		);
		expect(
			errorMessage(t, new ApiError(409, "element_in_use"), {
				element_in_use: "Autre phrase",
			}),
		).toBe("Autre phrase");
		expect(errorMessage(t, new OfflineError())).toBe(fr.errors.offline);
		expect(errorMessage(t, new ApiError(502, undefined))).toBe(
			fr.errors.server,
		);
	});
});
