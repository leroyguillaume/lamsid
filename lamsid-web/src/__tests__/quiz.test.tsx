import { screen, waitFor } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fr } from "@/i18n/fr";
import * as attempts from "@/offline/attempts";
import { pendingAttempts } from "@/offline/attempts";
import {
	alphabetCourse,
	darijaCourse,
	listQuestion,
	question,
} from "@/test/fixtures";
import { publish, renderApp, setOnline, signedIn } from "@/test/render";
import { fakeApi } from "@/test/server";

afterEach(() => {
	vi.unstubAllGlobals();
});

beforeEach(() => {
	// A generator stuck at its top keeps the order as written: the fixtures'
	// first choice is the correct one.
	vi.spyOn(Math, "random").mockReturnValue(0.999_999);
});

async function answer(user: UserEvent, choice: string) {
	await user.click(await screen.findByRole("button", { name: choice }));
	await user.click(screen.getByRole("button", { name: fr.quiz.validate }));
}

async function next(user: UserEvent) {
	await user.click(screen.getByRole("button", { name: fr.quiz.continue }));
}

/** Answers the first section of the alphabet course, `wrong` questions wrongly. */
async function takeAlphabetQuiz(user: UserEvent, wrong = 0) {
	const answers: [string, string][] = [
		["ا", "ب"],
		["Audio 1", "Audio 2"],
		["ب", "ا"],
		["Audio 1", "Audio 2"],
		["ا", "ح"],
	];
	for (const [index, [right, bad]] of answers.entries()) {
		await answer(user, index < wrong ? bad : right);
		await next(user);
	}
}

/** Opens a quiz whose only question is a list of two answers to type. */
async function openListQuiz() {
	const fake = fakeApi();
	signedIn(fake);
	const course = darijaCourse();
	const section = course.sections[0];
	if (!section) {
		throw new Error("no section");
	}
	section.questions = [
		listQuestion(section.id, "Cite deux piliers", [
			["Accomplir la prière", "salat"],
			["Verser l'aumône", "zakat"],
		]),
	];
	publish(fake, course);
	const { user } = renderApp(`/sections/${section.id}/quiz`);
	await screen.findByRole("heading", { name: "Cite deux piliers" });
	return { user, fake };
}

describe("quiz", () => {
	it("scores a list typed in any order", async () => {
		const { user, fake } = await openListQuiz();
		await user.type(screen.getByLabelText("Réponse 1"), "zakat");
		await user.type(screen.getByLabelText("Réponse 2"), "accomplir la priere");

		await user.click(screen.getByRole("button", { name: fr.quiz.validate }));

		expect(screen.getByRole("status")).toHaveTextContent(fr.quiz.correct);
		await next(user);
		expect(await screen.findByText("100 %")).toBeInTheDocument();
		expect([...fake.attempts.values()][0]).toMatchObject({ score: 1 });
	});

	it("shows the answers missing from a list", async () => {
		const { user } = await openListQuiz();
		await user.type(screen.getByLabelText("Réponse 1"), "salat");

		await user.click(screen.getByRole("button", { name: fr.quiz.validate }));

		expect(screen.getByRole("status")).toHaveTextContent(
			`${fr.quiz.wrong}${fr.quiz.missing} Verser l'aumône`,
		);
	});

	it("shows the form of the letter whose audio it asks for", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		const section = course.sections[0];
		const asked = section?.questions[1];
		if (!section || !asked) {
			throw new Error("no question");
		}
		section.questions = [{ ...asked, sourceForm: "medial" }];
		publish(fake, course);

		renderApp(`/sections/${section.id}/quiz`);

		expect(await screen.findByText("ـاـ")).toBeInTheDocument();
		expect(
			screen.getByRole("heading", {
				name: fr.quiz.prompt.text_to_audio_letter,
			}),
		).toBeInTheDocument();
	});

	it("stops a choice's audio when the next question offers it too", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		const section = course.sections[0];
		const asked = section?.questions[1];
		if (!section || !asked) {
			throw new Error("no question");
		}
		section.questions = [asked, { ...asked, id: crypto.randomUUID() }];
		publish(fake, course);
		const { user } = renderApp(`/sections/${section.id}/quiz`);
		const listen = await screen.findByRole("button", {
			name: "Écouter l'audio 1",
		});
		await waitFor(() => expect(listen).toBeEnabled());
		await user.click(listen);
		await screen.findByRole("button", { name: fr.common.pause });
		await answer(user, "Audio 1");

		await next(user);

		expect(
			screen.getByRole("button", { name: "Écouter l'audio 1" }),
		).toBeInTheDocument();
	});

	it("leaves only the current question's audio on screen", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		const section = course.sections[0];
		const heard = section?.questions[0];
		if (!section || !heard) {
			throw new Error("no question");
		}
		section.questions = [heard, { ...heard, id: crypto.randomUUID() }];
		publish(fake, course);
		const { user } = renderApp(`/sections/${section.id}/quiz`);
		await answer(user, "ا");

		await next(user);

		expect(
			screen.getAllByRole("button", { name: fr.common.listen }),
		).toHaveLength(1);
	});

	it("asks each kind of question and scores a pass", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		const section = course.sections[0];
		const { user } = renderApp(`/sections/${section?.id}/quiz`);

		expect(
			await screen.findByRole("heading", {
				name: fr.quiz.prompt.audio_to_text_letter,
			}),
		).toBeInTheDocument();
		expect(screen.getByText("1 / 5")).toBeInTheDocument();
		expect(
			screen.getByRole("button", { name: fr.quiz.validate }),
		).toBeDisabled();
		await answer(user, "ا");
		expect(screen.getByRole("status")).toHaveTextContent(fr.quiz.correct);
		expect(
			screen.getByRole("button", { name: fr.quiz.continue }),
		).toHaveFocus();
		await next(user);

		expect(
			screen.getByRole("heading", {
				name: fr.quiz.prompt.text_to_audio_letter,
			}),
		).toBeInTheDocument();
		expect(
			screen.getByRole("button", { name: "Écouter l'audio 1" }),
		).toBeInTheDocument();
		await answer(user, "Audio 2");
		expect(screen.getByRole("status")).toHaveTextContent(
			`${fr.quiz.wrong}${fr.quiz.answer} Audio 1`,
		);
		await next(user);
		for (const choice of ["ب", "Audio 1", "ا"]) {
			await answer(user, choice);
			await next(user);
		}

		expect(
			await screen.findByRole("heading", { name: fr.result.passed }),
		).toBeInTheDocument();
		expect(screen.getByText("80 %")).toBeInTheDocument();
		expect(screen.getByText("+50 XP")).toBeInTheDocument();
		expect(
			screen.getByText(fr.badges.first_section_passed),
		).toBeInTheDocument();
		expect(screen.getByText("Section 2 débloquée")).toBeInTheDocument();
		expect(screen.queryByText(fr.result.pending)).not.toBeInTheDocument();
		expect(
			screen.getByRole("link", { name: fr.result.nextSection }),
		).toHaveAttribute("href", `/lessons/${course.sections[1]?.lessons[0]?.id}`);
		const [recorded] = fake.attempts.values();
		expect(recorded).toMatchObject({
			sectionId: section?.id,
			score: 4,
			questionCount: 5,
			xp: 50,
		});
		expect(fake.enrollments.has(course.course.id)).toBe(true);
	});

	it("earns 10 XP for a later pass, with no new badge", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		const { user } = renderApp(`/sections/${course.sections[0]?.id}/quiz`);
		await takeAlphabetQuiz(user);
		await screen.findByRole("heading", { name: fr.result.passed });

		await user.click(
			screen.getByRole("link", { name: fr.result.backToCourse }),
		);
		await user.click(
			(
				await screen.findAllByRole("link", { name: /Quiz de section/ })
			)[0] as HTMLElement,
		);
		await takeAlphabetQuiz(user);

		expect(await screen.findByText("+10 XP")).toBeInTheDocument();
		expect(screen.getByText("60 XP au total")).toBeInTheDocument();
		expect(screen.queryByText(fr.result.newBadge)).not.toBeInTheDocument();
	});

	it("offers another attempt after a failure, without limit", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		const { user } = renderApp(`/sections/${course.sections[0]?.id}/quiz`);

		await takeAlphabetQuiz(user, 2);

		expect(
			await screen.findByRole("heading", { name: fr.result.failed }),
		).toBeInTheDocument();
		expect(screen.getByText("60 %")).toBeInTheDocument();
		expect(screen.getByText("+0 XP")).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: fr.result.retry }));

		expect(await screen.findByText("1 / 5")).toBeInTheDocument();
		await takeAlphabetQuiz(user, 2);
		await screen.findByRole("heading", { name: fr.result.failed });
		expect(fake.attempts.size).toBe(2);
	});

	it("asks for translations of a phrase, shown or heard", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = darijaCourse();
		publish(fake, course);
		const { user } = renderApp(`/sections/${course.sections[0]?.id}/quiz`);

		expect(
			await screen.findByRole("heading", {
				name: fr.quiz.prompt.text_to_translation_phrase,
			}),
		).toBeInTheDocument();
		expect(screen.getByText("وَاشْ رَاكْ؟")).toHaveAttribute("dir", "rtl");
		await answer(user, "Comment vas-tu ?");
		await next(user);
		expect(
			screen.getByRole("heading", {
				name: fr.quiz.prompt.audio_to_translation,
			}),
		).toBeInTheDocument();
		await answer(user, "Merci");
		await next(user);

		expect(await screen.findByText("100 %")).toBeInTheDocument();
	});

	it("shows a translation and asks for the audio of its phrase", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = darijaCourse();
		const section = course.sections[0];
		const [first, second] = section?.lessons[0]?.elements ?? [];
		if (!section || !first || !second) {
			throw new Error("two phrases expected");
		}
		section.questions = [
			question(section.id, "translation_to_audio", first, [first, second]),
		];
		publish(fake, course);

		const { user } = renderApp(`/sections/${section.id}/quiz`);

		expect(
			await screen.findByRole("heading", {
				name: fr.quiz.prompt.translation_to_audio,
			}),
		).toBeInTheDocument();
		expect(screen.getByText("Comment vas-tu ?")).toBeInTheDocument();
		expect(screen.queryByText("وَاشْ رَاكْ؟")).not.toBeInTheDocument();
		await answer(user, "Audio 2");
		expect(screen.getByRole("status")).toHaveTextContent(
			`${fr.quiz.wrong}${fr.quiz.answer} Audio 1`,
		);
	});

	it("shows a translation and asks for its Arabic", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = darijaCourse();
		const section = course.sections[0];
		const phrase = section?.lessons[0]?.elements[0];
		if (!section || !phrase) {
			throw new Error("a phrase expected");
		}
		section.questions = [
			question(section.id, "translation_to_text", phrase, ["وَاشْ رَاكْ؟", "صَحَّا"]),
		];
		publish(fake, course);

		renderApp(`/sections/${section.id}/quiz`);

		expect(
			await screen.findByRole("heading", {
				name: fr.quiz.prompt.translation_to_text,
			}),
		).toBeInTheDocument();
		expect(screen.getByText("Comment vas-tu ?")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "صَحَّا" })).toBeInTheDocument();
	});

	it("runs offline, queues the attempt and sends it when the network returns", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		const { user } = renderApp(`/courses/${course.course.id}`);
		await user.click(
			await screen.findByRole("button", { name: fr.offline.download }),
		);
		await screen.findByText(/Disponible hors ligne · \d/);
		setOnline(false);

		await user.click(screen.getByRole("link", { name: /Quiz de section/ }));
		await takeAlphabetQuiz(user);

		expect(await screen.findByText(fr.result.pending)).toBeInTheDocument();
		expect(screen.getByText("+50 XP")).toBeInTheDocument();
		expect(screen.getByText("Section 2 débloquée")).toBeInTheDocument();
		expect(await pendingAttempts()).toHaveLength(1);
		expect(fake.attempts.size).toBe(0);

		await user.click(
			screen.getByRole("link", { name: fr.result.backToCourse }),
		);
		expect(
			await screen.findByRole("link", { name: "Tā’" }),
		).toBeInTheDocument();
		expect(screen.getByText("1 / 3 sections")).toBeInTheDocument();

		setOnline(true);
		await waitFor(() => expect(fake.attempts.size).toBe(1));
		expect(await pendingAttempts()).toEqual([]);
	});

	it("reaches the result without crypto.randomUUID", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		vi.stubGlobal("crypto", {
			getRandomValues: crypto.getRandomValues.bind(crypto),
			subtle: crypto.subtle,
		});
		const { user } = renderApp(`/sections/${course.sections[0]?.id}/quiz`);

		await takeAlphabetQuiz(user);

		expect(
			await screen.findByRole("heading", { name: fr.result.passed }),
		).toBeInTheDocument();
	});

	it("says when the attempt cannot be saved and saves it on retry", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		vi.spyOn(attempts, "enqueueAttempt").mockRejectedValueOnce(
			new Error("storage unavailable"),
		);
		const { user } = renderApp(`/sections/${course.sections[0]?.id}/quiz`);

		await takeAlphabetQuiz(user);

		expect(await screen.findByText(fr.quiz.saveFailed)).toBeInTheDocument();
		expect(fake.attempts.size).toBe(0);
		await user.click(screen.getByRole("button", { name: fr.quiz.saveRetry }));
		expect(
			await screen.findByRole("heading", { name: fr.result.passed }),
		).toBeInTheDocument();
		expect(fake.attempts.size).toBe(1);
	});
});
