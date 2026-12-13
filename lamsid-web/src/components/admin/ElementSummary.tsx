import type { LessonElement } from "@/api/types";
import { ArabicText } from "@/components/ArabicText";

/** One line naming an element: its Arabic right to left, then its French. */
export function ElementSummary({ element }: { element: LessonElement }) {
	switch (element.kind) {
		case "letter":
			return (
				<span className="element-summary">
					<ArabicText size="sm">{element.character}</ArabicText>
					<span>{element.name}</span>
				</span>
			);
		case "phrase":
			return (
				<span className="element-summary">
					<ArabicText size="sm">{element.arabic}</ArabicText>
					<span>{element.translation}</span>
				</span>
			);
		case "verse":
			return (
				<span className="element-summary">
					<span>
						{element.surah}:{element.verse}
					</span>
					<span>{element.translation}</span>
				</span>
			);
		case "text":
			return (
				<span className="element-summary">
					<span>{element.body}</span>
				</span>
			);
	}
}
