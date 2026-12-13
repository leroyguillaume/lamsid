import { useTranslation } from "react-i18next";
import type { LessonElement } from "@/api/types";
import { ArabicText } from "@/components/ArabicText";
import { AudioPlayer } from "@/components/AudioPlayer";

type Kind<K extends LessonElement["kind"]> = Extract<
	LessonElement,
	{ kind: K }
>;

const arabicDigits = new Intl.NumberFormat("ar", { numberingSystem: "arab" });

/** The verse-end mark: the verse's number, in Arabic digits, in a circle. */
export function VerseNumber({ verse }: { verse: number }) {
	return (
		<span lang="ar" className="verse-number" aria-hidden="true">
			{arabicDigits.format(verse)}
		</span>
	);
}

function LetterView({ element }: { element: Kind<"letter"> }) {
	const { t } = useTranslation();
	const forms = [
		["isolated", element.isolated],
		["initial", element.initial],
		["medial", element.medial],
		["final", element.final],
	] as const;
	return (
		<div className="element element--letter">
			<div className="letter-tile">
				<ArabicText size="display">{element.character}</ArabicText>
			</div>
			<p className="element__name">{element.name}</p>
			{element.audio ? <AudioPlayer audio={element.audio} /> : null}
			<ul className="letter-forms" dir="rtl">
				{forms.map(([form, glyph]) => (
					<li key={form} className="letter-forms__item">
						<ArabicText size="lg">{glyph}</ArabicText>
						<span dir="ltr" className="letter-forms__label">
							{t(`lesson.forms.${form}`)}
						</span>
					</li>
				))}
			</ul>
		</div>
	);
}

function PhraseView({ element }: { element: Kind<"phrase"> }) {
	return (
		<div className="element">
			<div className="card card--center">
				<ArabicText size="lg" as="p">
					{element.arabic}
				</ArabicText>
				{element.transliteration ? (
					<p className="transliteration">{element.transliteration}</p>
				) : null}
				<hr className="divider" />
				<p className="translation">{element.translation}</p>
			</div>
			{element.audio ? <AudioPlayer audio={element.audio} /> : null}
		</div>
	);
}

function VerseView({ element }: { element: Kind<"verse"> }) {
	const { t } = useTranslation();
	return (
		<div className="element">
			<div className="verse-header">
				<span className="chip chip--amber">{t("lesson.warsh")}</span>
				<span className="muted">
					{t("lesson.verseReference", {
						surah: element.surah,
						verse: element.verse,
					})}
				</span>
			</div>
			<div className="card card--center">
				<p className="verse-text">
					<ArabicText size="lg" quran>
						{element.arabic}
					</ArabicText>{" "}
					<VerseNumber verse={element.verse} />
				</p>
				<p className="translation">{element.translation}</p>
				{element.audio ? <AudioPlayer audio={element.audio} /> : null}
			</div>
		</div>
	);
}

function TextView({ element }: { element: Kind<"text"> }) {
	return (
		<div className="element">
			<p className="card prose">{element.body}</p>
		</div>
	);
}

export function ElementView({ element }: { element: LessonElement }) {
	switch (element.kind) {
		case "letter":
			return <LetterView element={element} />;
		case "phrase":
			return <PhraseView element={element} />;
		case "verse":
			return <VerseView element={element} />;
		case "text":
			return <TextView element={element} />;
	}
}
