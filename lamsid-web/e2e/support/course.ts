import { randomUUID } from "node:crypto";
import type { QuestionKind } from "@/api/types";
import type { Api } from "./api";

/** How the learner picks a choice on screen: by its text, or by its number among audio choices. */
export type Pick = { text: string } | { audio: number };

/** A question as the learner meets it, in the order the admin wrote it. */
export interface ScriptedQuestion {
	kind: QuestionKind;
	right: Pick;
	wrong: Pick;
}

export interface SeededSection {
	id: string;
	title: string;
	lessonId: string;
	lessonTitle: string;
	questions: ScriptedQuestion[];
}

export interface SeededCourse {
	id: string;
	title: string;
	sections: SeededSection[];
}

const LETTERS = [
	{ character: "ب", name: "Ba", forms: ["ب", "بـ", "ـبـ", "ـب"] },
	{ character: "ت", name: "Ta", forms: ["ت", "تـ", "ـتـ", "ـت"] },
	{ character: "ث", name: "Tha", forms: ["ث", "ثـ", "ـثـ", "ـث"] },
] as const;

const PHRASES = [
	{ arabic: "واش راك؟", translation: "Comment vas-tu ?" },
	{ arabic: "صحة", translation: "Merci" },
	{ arabic: "بسلامة", translation: "Au revoir" },
] as const;

/**
 * A published darija course whose sections each hold one lesson (a letter and a
 * phrase, both with audio) and a quiz of the four question kinds.
 */
export async function seedDarijaCourse(
	admin: Api,
	sectionCount = 2,
): Promise<SeededCourse> {
	const title = `Darija ${randomUUID().slice(0, 6)}`;
	const course = await admin.createCourse({
		title,
		description: "Cours de test de bout en bout.",
		kind: "arabic",
		variant: "darija",
	});
	const sections: SeededSection[] = [];
	for (let index = 0; index < sectionCount; index++) {
		const letter = LETTERS[index % LETTERS.length];
		const phrase = PHRASES[index % PHRASES.length];
		const other = PHRASES[(index + 1) % PHRASES.length];
		if (!letter || !phrase || !other) {
			throw new Error("no seed content");
		}
		const sectionTitle = `Section ${index + 1}`;
		const section = await admin.createSection(course.id, sectionTitle);
		const lessonTitle = `Leçon ${index + 1}`;
		const lesson = await admin.createLesson(section.id, lessonTitle);
		const letterElement = await admin.createElement(lesson.id, {
			kind: "letter",
			character: letter.character,
			name: letter.name,
			isolated: letter.forms[0],
			initial: letter.forms[1],
			medial: letter.forms[2],
			final: letter.forms[3],
		});
		const phraseElement = await admin.createElement(lesson.id, {
			kind: "phrase",
			arabic: phrase.arabic,
			translation: phrase.translation,
			transliteration: null,
		});
		await admin.uploadAudio(letterElement.id, 440);
		await admin.uploadAudio(phraseElement.id, 660);
		const wrongLetter = LETTERS[(index + 1) % LETTERS.length]?.character ?? "";

		await admin.createQuestion(section.id, {
			kind: "audio_to_text",
			sourceElementId: letterElement.id,
			choices: [
				{ correct: true, text: letter.character },
				{ correct: false, text: wrongLetter },
			],
		});
		await admin.createQuestion(section.id, {
			kind: "text_to_audio",
			sourceElementId: phraseElement.id,
			choices: [
				{ correct: false, elementId: letterElement.id },
				{ correct: true, elementId: phraseElement.id },
			],
		});
		await admin.createQuestion(section.id, {
			kind: "text_to_translation",
			sourceElementId: phraseElement.id,
			choices: [
				{ correct: true, text: phrase.translation },
				{ correct: false, text: other.translation },
			],
		});
		await admin.createQuestion(section.id, {
			kind: "audio_to_translation",
			sourceElementId: phraseElement.id,
			choices: [
				{ correct: false, text: other.translation },
				{ correct: true, text: phrase.translation },
			],
		});
		sections.push({
			id: section.id,
			title: sectionTitle,
			lessonId: lesson.id,
			lessonTitle,
			questions: [
				{
					kind: "audio_to_text",
					right: { text: letter.character },
					wrong: { text: wrongLetter },
				},
				{ kind: "text_to_audio", right: { audio: 2 }, wrong: { audio: 1 } },
				{
					kind: "text_to_translation",
					right: { text: phrase.translation },
					wrong: { text: other.translation },
				},
				{
					kind: "audio_to_translation",
					right: { text: phrase.translation },
					wrong: { text: other.translation },
				},
			],
		});
	}
	await admin.setStatus(course.id, "published");
	return { id: course.id, title, sections };
}
