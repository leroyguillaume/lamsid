import type {
	Audio,
	CoursePackage,
	LessonElement,
	PackageSection,
	Question,
} from "@/api/types";

export function id(): string {
	return crypto.randomUUID();
}

export function audio(byteSize = 2048): Audio {
	return { id: id(), contentType: "audio/mpeg", byteSize };
}

export function letter(
	lessonId: string,
	character: string,
	name: string,
): LessonElement {
	return {
		id: id(),
		lessonId,
		kind: "letter",
		character,
		name,
		isolated: character,
		initial: `${character}ـ`,
		medial: `ـ${character}ـ`,
		final: `ـ${character}`,
		audio: audio(),
	};
}

export function phrase(
	lessonId: string,
	arabic: string,
	translation: string,
	transliteration?: string,
): LessonElement {
	return {
		id: id(),
		lessonId,
		kind: "phrase",
		arabic,
		translation,
		...(transliteration ? { transliteration } : {}),
		audio: audio(),
	};
}

export function verse(
	lessonId: string,
	surah: number,
	number: number,
	arabic: string,
	translation: string,
): LessonElement {
	return {
		id: id(),
		lessonId,
		kind: "verse",
		surah,
		verse: number,
		arabic,
		translation,
		audio: audio(),
	};
}

export function text(lessonId: string, body: string): LessonElement {
	return { id: id(), lessonId, kind: "text", body, audio: null };
}

/** A question whose first choice is the correct one. */
export function question(
	sectionId: string,
	kind: Question["kind"],
	source: LessonElement,
	choices: readonly (string | LessonElement)[],
): Question {
	return {
		id: id(),
		sectionId,
		kind,
		source,
		choices: choices.map((choice, index) =>
			typeof choice === "string"
				? {
						text: choice,
						elementId: null,
						audio: null,
						correct: index === 0,
						accepted: [],
					}
				: {
						text: null,
						elementId: choice.id,
						audio: choice.audio ?? null,
						correct: index === 0,
						accepted: [],
					},
		),
	};
}

/** A `list` question, each answer followed by the other wordings it takes. */
export function listQuestion(
	sectionId: string,
	prompt: string,
	answers: readonly [string, ...string[]][],
): Question {
	return {
		id: id(),
		sectionId,
		kind: "list",
		source: null,
		prompt,
		choices: answers.map(([text, ...accepted]) => ({
			text,
			elementId: null,
			audio: null,
			correct: true,
			accepted,
		})),
	};
}

interface SectionSpec {
	title: string;
	lessons: { title: string; elements: (lessonId: string) => LessonElement[] }[];
	questions: (sectionId: string, elements: LessonElement[]) => Question[];
}

function section(spec: SectionSpec): PackageSection {
	const sectionId = id();
	const lessons = spec.lessons.map((lesson) => {
		const lessonId = id();
		return {
			id: lessonId,
			sectionId,
			courseId: "",
			title: lesson.title,
			elements: lesson.elements(lessonId),
		};
	});
	return {
		id: sectionId,
		title: spec.title,
		lessons,
		questions: spec.questions(
			sectionId,
			lessons.flatMap((l) => l.elements),
		),
	};
}

function course(
	base: Pick<CoursePackage["course"], "kind" | "title" | "description"> & {
		variant?: "literary" | "darija";
	},
	sections: PackageSection[],
): CoursePackage {
	const courseId = id();
	const stamped = sections.map((s) => ({
		...s,
		lessons: s.lessons.map((l) => ({ ...l, courseId })),
	}));
	const audios = stamped.flatMap((s) =>
		s.lessons.flatMap((l) =>
			l.elements.flatMap((e) => (e.audio ? [e.audio] : [])),
		),
	);
	return {
		version: 1,
		course: {
			id: courseId,
			kind: base.kind,
			variant: base.variant ?? null,
			title: base.title,
			description: base.description,
			status: "published",
			packageVersion: 1,
			createdAt: "2026-12-01T10:00:00Z",
			updatedAt: "2026-12-01T10:00:00Z",
		},
		sections: stamped,
		audios,
	};
}

function letterSection(
	title: string,
	letters: [string, string][],
): PackageSection {
	return section({
		title,
		lessons: letters.map(([character, name]) => ({
			title: name,
			elements: (lessonId) => [letter(lessonId, character, name)],
		})),
		questions: (sectionId, elements) => {
			const [first, second] = elements;
			if (
				!first ||
				!second ||
				first.kind !== "letter" ||
				second.kind !== "letter"
			) {
				throw new Error("a letter section needs two letters");
			}
			return [
				question(sectionId, "audio_to_text", first, [
					first.character,
					second.character,
					"ث",
					"ج",
				]),
				question(sectionId, "text_to_audio", first, [first, second]),
				question(sectionId, "audio_to_text", second, [
					second.character,
					first.character,
				]),
				question(sectionId, "text_to_audio", second, [second, first]),
				question(sectionId, "audio_to_text", first, [
					first.character,
					"ح",
					"خ",
				]),
			];
		},
	});
}

/** An `arabic` course of three sections, each a quiz of five questions. */
export function alphabetCourse(): CoursePackage {
	return course(
		{
			kind: "arabic",
			variant: "literary",
			title: "Alphabet arabe",
			description: "Les lettres, une à une.",
		},
		[
			letterSection("Alif et bā’", [
				["ا", "Alif"],
				["ب", "Bā’"],
			]),
			letterSection("Tā’ et thā’", [
				["ت", "Tā’"],
				["ث", "Thā’"],
			]),
			letterSection("Jīm et ḥā’", [
				["ج", "Jīm"],
				["ح", "Ḥā’"],
			]),
		],
	);
}

/** A `darija` course with phrases, to read and to translate. */
export function darijaCourse(): CoursePackage {
	return course(
		{
			kind: "arabic",
			variant: "darija",
			title: "Darija au quotidien",
			description: "",
		},
		[
			section({
				title: "Saluer",
				lessons: [
					{
						title: "Comment ça va",
						elements: (lessonId) => [
							phrase(lessonId, "وَاشْ رَاكْ؟", "Comment vas-tu ?", "wach rak ?"),
							phrase(lessonId, "صَحَّا", "Merci", "saha"),
						],
					},
				],
				questions: (sectionId, [first, second]) => {
					if (!first || !second) {
						throw new Error("two phrases expected");
					}
					return [
						question(sectionId, "text_to_translation", first, [
							"Comment vas-tu ?",
							"Où vas-tu ?",
							"Merci",
						]),
						question(sectionId, "audio_to_translation", second, [
							"Merci",
							"Bonjour",
							"Au revoir",
						]),
					];
				},
			}),
		],
	);
}

/** An `islam` course: a verse in the Warsh reading, and a paragraph. */
export function fatihaCourse(): CoursePackage {
	return course(
		{
			kind: "islam",
			title: "Al-Fâtiha",
			description: "La sourate d'ouverture.",
		},
		[
			section({
				title: "Les premiers versets",
				lessons: [
					{
						title: "Louange",
						elements: (lessonId) => [
							text(lessonId, "La Fâtiha ouvre le Coran."),
							verse(
								lessonId,
								1,
								1,
								"ٱلْحَمْدُ لِلَّهِ رَبِّ ٱلْعَٰلَمِينَ",
								"Louange à Allah, Seigneur des mondes",
							),
						],
					},
				],
				questions: (sectionId, elements) => {
					const source = elements.find((e) => e.kind === "verse");
					if (!source) {
						throw new Error("a verse expected");
					}
					return [
						question(sectionId, "text_to_translation", source, [
							"Louange à Allah, Seigneur des mondes",
							"Le Tout Miséricordieux",
						]),
					];
				},
			}),
		],
	);
}
