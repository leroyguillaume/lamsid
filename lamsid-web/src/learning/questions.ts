import type { QuestionKind } from "@/api/types";

/** Whether the question's choices are audios of elements rather than texts. */
export function audioChoices(kind: QuestionKind): boolean {
	return kind === "text_to_audio" || kind === "translation_to_audio";
}

/** Whether the question shows its source's translation, which a letter lacks. */
export function showsTranslation(kind: QuestionKind): boolean {
	return kind === "translation_to_audio" || kind === "translation_to_text";
}
