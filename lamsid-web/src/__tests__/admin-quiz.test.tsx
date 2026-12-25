import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CoursePackage } from "@/api/types";
import { fr } from "@/i18n/fr";
import { alphabetCourse, darijaCourse } from "@/test/fixtures";
import { publish, renderApp, signedIn } from "@/test/render";
import { fakeApi } from "@/test/server";

function openQuiz(course: CoursePackage) {
	const fake = fakeApi();
	signedIn(fake, "admin");
	publish(fake, course);
	const section = course.sections[0];
	if (!section) {
		throw new Error("no section");
	}
	const view = renderApp(
		`/admin/courses/${course.course.id}/sections/${section.id}/quiz`,
	);
	return { ...view, fake, section };
}

function main() {
	return within(screen.getByRole("main"));
}

describe("quiz editor", () => {
	it("lists the questions with their kind, source and answer", async () => {
		openQuiz(darijaCourse());
		await screen.findByRole("button", {
			name: `${fr.admin.edit} : Question 1`,
		});
		const items = within(main().getByRole("list")).getAllByRole("listitem");
		expect(items).toHaveLength(2);
		expect(items[0]).toHaveTextContent(fr.admin.quiz.kinds.text_to_translation);
		expect(items[0]).toHaveTextContent("وَاشْ رَاكْ؟Comment vas-tu ?");
		expect(items[1]).toHaveTextContent(
			fr.admin.quiz.kinds.audio_to_translation,
		);
	});

	it("writes a translation question by hand, exactly one choice correct", async () => {
		const { user, section } = openQuiz(darijaCourse());
		await user.click(
			await screen.findByRole("button", { name: fr.admin.quiz.add }),
		);
		await user.selectOptions(
			screen.getByLabelText(fr.admin.quiz.kind),
			fr.admin.quiz.kinds.text_to_translation,
		);
		await user.selectOptions(
			screen.getByLabelText(fr.admin.quiz.source),
			"صَحَّا · Merci",
		);
		await user.type(screen.getByLabelText("Choix 1"), "Merci");
		await user.type(screen.getByLabelText("Choix 2"), "Pardon");
		await user.click(
			screen.getByRole("button", { name: fr.admin.quiz.addChoice }),
		);
		await user.type(screen.getByLabelText("Choix 3"), "Bonsoir");
		await user.click(screen.getByRole("button", { name: fr.admin.save }));
		expect(
			screen.getByText(fr.admin.validation.oneCorrect),
		).toBeInTheDocument();
		expect(section.questions).toHaveLength(2);

		await user.click(screen.getByLabelText("Bonne réponse : choix 1"));
		await user.click(screen.getByRole("button", { name: fr.admin.save }));

		await waitFor(() => expect(section.questions).toHaveLength(3));
		expect(section.questions[2]).toMatchObject({
			kind: "text_to_translation",
			source: { arabic: "صَحَّا" },
			choices: [
				{ text: "Merci", correct: true },
				{ text: "Pardon", correct: false },
				{ text: "Bonsoir", correct: false },
			],
		});
		expect(
			await main().findByRole("button", {
				name: `${fr.admin.edit} : Question 3`,
			}),
		).toBeInTheDocument();
	});

	it("takes the audios of the course's elements as the choices of a text-to-audio question", async () => {
		const course = alphabetCourse();
		const { user, section } = openQuiz(course);
		const ta = course.sections[1]?.lessons[0]?.elements[0];
		await user.click(
			await screen.findByRole("button", { name: fr.admin.quiz.add }),
		);
		await user.selectOptions(
			screen.getByLabelText(fr.admin.quiz.kind),
			fr.admin.quiz.kinds.text_to_audio,
		);
		await user.selectOptions(
			screen.getByLabelText(fr.admin.quiz.source),
			"ا · Alif",
		);
		const first = screen.getByLabelText("Choix 1");
		expect(first.tagName).toBe("SELECT");
		expect(
			within(first).getByRole("group", { name: "Tā’ et thā’ · Tā’" }),
		).toBeInTheDocument();
		await user.selectOptions(first, "ا · Alif");
		await user.selectOptions(screen.getByLabelText("Choix 2"), "ت · Tā’");
		await user.click(screen.getByLabelText("Bonne réponse : choix 1"));
		await user.click(screen.getByRole("button", { name: fr.admin.save }));

		await waitFor(() => expect(section.questions).toHaveLength(6));
		const added = section.questions[5];
		expect(added?.kind).toBe("text_to_audio");
		expect(added?.choices.map((c) => [c.elementId, c.correct, c.text])).toEqual(
			[
				[section.lessons[0]?.elements[0]?.id, true, null],
				[ta?.id, false, null],
			],
		);
	});

	it("asks for the audio of a letter's medial form", async () => {
		const { user, section } = openQuiz(alphabetCourse());
		await user.click(
			await screen.findByRole("button", { name: fr.admin.quiz.add }),
		);
		await user.selectOptions(
			screen.getByLabelText(fr.admin.quiz.kind),
			fr.admin.quiz.kinds.text_to_audio,
		);
		await user.selectOptions(
			screen.getByLabelText(fr.admin.quiz.source),
			"ب · Bā’",
		);
		await user.selectOptions(
			screen.getByLabelText(fr.admin.quiz.form),
			fr.lesson.forms.medial,
		);
		await user.selectOptions(screen.getByLabelText("Choix 1"), "ب · Bā’");
		await user.selectOptions(screen.getByLabelText("Choix 2"), "ا · Alif");
		await user.click(screen.getByLabelText("Bonne réponse : choix 1"));

		await user.click(screen.getByRole("button", { name: fr.admin.save }));

		await waitFor(() => expect(section.questions).toHaveLength(6));
		expect(section.questions[5]).toMatchObject({
			kind: "text_to_audio",
			source: { character: "ب" },
			sourceForm: "medial",
		});
	});

	it("writes a list of answers to type", async () => {
		const { user, section } = openQuiz(darijaCourse());
		await user.click(
			await screen.findByRole("button", { name: fr.admin.quiz.add }),
		);
		await user.selectOptions(
			screen.getByLabelText(fr.admin.quiz.kind),
			fr.admin.quiz.kinds.list,
		);
		await user.type(
			screen.getByLabelText(fr.admin.quiz.prompt),
			"Cite deux piliers",
		);
		await user.type(screen.getByLabelText("Choix 1"), "Prière");
		await user.type(
			screen.getByLabelText(/^Variantes de la réponse 1/),
			"salat",
		);
		await user.type(screen.getByLabelText("Choix 2"), "Aumône");

		await user.click(screen.getByRole("button", { name: fr.admin.save }));

		await waitFor(() => expect(section.questions).toHaveLength(3));
		expect(section.questions[2]).toMatchObject({
			kind: "list",
			prompt: "Cite deux piliers",
			choices: [
				{ text: "Prière", accepted: ["salat"], correct: true },
				{ text: "Aumône", accepted: [], correct: true },
			],
		});
	});

	it("offers no form outside a letter-to-audio question", async () => {
		const { user } = openQuiz(alphabetCourse());
		await user.click(
			await screen.findByRole("button", { name: fr.admin.quiz.add }),
		);

		await user.selectOptions(
			screen.getByLabelText(fr.admin.quiz.source),
			"ب · Bā’",
		);

		expect(screen.queryByLabelText(fr.admin.quiz.form)).not.toBeInTheDocument();
	});

	it("edits, reorders and deletes questions", async () => {
		const { user, section, fake } = openQuiz(darijaCourse());
		const [first, second] = section.questions;

		await user.click(
			await screen.findByRole("button", {
				name: `${fr.admin.edit} : Question 1`,
			}),
		);
		const choice = screen.getByLabelText("Choix 2");
		await user.clear(choice);
		await user.type(choice, "Où es-tu ?");
		await user.click(screen.getByRole("button", { name: fr.admin.save }));
		expect(await screen.findByText(fr.admin.saved)).toBeInTheDocument();
		expect(section.questions[0]?.choices[1]?.text).toBe("Où es-tu ?");

		await user.click(
			screen.getByRole("button", { name: "Monter : Question 2" }),
		);
		await waitFor(() =>
			expect(section.questions.map((q) => q.id)).toEqual([
				second?.id,
				first?.id,
			]),
		);
		expect(fake.requests).toContain(
			`PUT /v1/sections/${section.id}/question-order`,
		);

		await user.click(
			screen.getByRole("button", { name: "Supprimer : Question 2" }),
		);
		await user.click(screen.getByRole("button", { name: fr.admin.confirm }));
		await waitFor(() => expect(section.questions).toHaveLength(1));
	});

	it("asks for elements first when the course has none to quiz on", async () => {
		const fake = fakeApi();
		signedIn(fake, "admin");
		const { user } = renderApp("/admin/courses/new");
		await user.type(
			await screen.findByLabelText(fr.admin.course.title),
			"Vide",
		);
		await user.click(
			screen.getByRole("button", { name: fr.admin.course.create }),
		);
		await user.type(await screen.findByLabelText(fr.admin.sections.add), "Une");
		await user.click(screen.getByRole("button", { name: fr.admin.add }));
		await user.click(
			await main().findByRole("link", { name: "Section 1 · Une" }),
		);
		await user.click(
			await main().findByRole("link", { name: "Quiz · 0 question" }),
		);

		expect(
			await screen.findByText(fr.admin.quiz.noElements),
		).toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: fr.admin.quiz.add }),
		).not.toBeInTheDocument();
	});
});
