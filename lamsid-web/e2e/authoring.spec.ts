import { randomUUID } from "node:crypto";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { newCredentials } from "./support/api";
import { toneWav } from "./support/audio";
import { env } from "./support/env";
import { courseCard, signIn, signUp } from "./support/learner";

const suffix = randomUUID().slice(0, 6);
const darija = `Darija au quotidien ${suffix}`;
const islam = `Les piliers ${suffix}`;

async function newCourse(
	page: Page,
	course: { title: string; kind: "Arabe" | "Islam"; variant?: "Darija" },
): Promise<void> {
	await page
		.getByRole("navigation", { name: "Navigation" })
		.getByRole("link", { name: "Admin" })
		.click();
	await page.getByRole("link", { name: "Nouveau cours" }).click();
	await page.getByLabel("Titre").fill(course.title);
	await page.getByLabel("Description").fill("Écrit de bout en bout.");
	for (const option of [course.kind, course.variant ?? course.kind]) {
		// The segmented control draws its label over the radio itself.
		await page.getByText(option, { exact: true }).click();
		await expect(page.getByRole("radio", { name: option })).toBeChecked();
	}
	await page.getByRole("button", { name: "Créer le cours" }).click();
	await expect(page.getByRole("heading", { name: course.title })).toBeVisible();
}

/** Adds a section from the course's overview, then a lesson to it, and opens the lesson. */
async function addSectionAndLesson(
	page: Page,
	section: string,
	lesson: string,
): Promise<void> {
	const pane = page.locator("main.editor__pane");
	await pane.getByLabel("Ajouter une section").fill(section);
	await pane.getByRole("button", { name: "Ajouter" }).click();
	await pane.getByRole("link", { name: `Section 1 · ${section}` }).click();
	await pane.getByLabel("Ajouter une leçon").fill(lesson);
	await pane.getByRole("button", { name: "Ajouter" }).click();
	await pane.getByRole("link", { name: `Leçon 1 · ${lesson}` }).click();
	await expect(
		pane.getByRole("heading", { name: `Leçon 1 · ${lesson}` }),
	).toBeVisible();
}

/** The card of the lesson's element at `number`, counted from 1. */
function elementCard(page: Page, number: number): Locator {
	return page.locator("li.element-card").filter({
		has: page.getByRole("button", { name: `Supprimer : Élément ${number}` }),
	});
}

async function uploadAudio(card: Locator, name: string): Promise<void> {
	await card.getByLabel("Fichier audio").setInputFiles({
		name,
		mimeType: "audio/wav",
		buffer: toneWav(),
	});
	await expect(card.getByText(`À envoyer : ${name}`)).toBeVisible();
	await card.getByRole("button", { name: "Envoyer" }).click();
	await expect(card.getByText("Audio envoyé.")).toBeVisible();
}

async function recordAudio(card: Locator): Promise<void> {
	await card.getByRole("tab", { name: "Enregistrer au micro" }).click();
	await card.getByRole("button", { name: "Démarrer l'enregistrement" }).click();
	await expect(card.getByRole("timer")).not.toHaveText("0:00");
	await card.getByRole("button", { name: "Arrêter l'enregistrement" }).click();
	await expect(card.getByText(/^À envoyer : enregistrement de/)).toBeVisible();
	await card.getByRole("button", { name: "Envoyer" }).click();
	await expect(card.getByText("Audio envoyé.")).toBeVisible();
}

/** From a lesson's editor up to its section's, then to the quiz: the outline is a wide-screen aside. */
async function openQuizFromLesson(page: Page): Promise<void> {
	await page.getByRole("link", { name: "Retour" }).click();
	await page.getByRole("link", { name: "Quiz · 0 question" }).click();
	await expect(page.getByRole("heading", { name: "Quiz" })).toBeVisible();
}

interface QuestionInput {
	kind: string;
	source: string;
	choices: readonly { text?: string; element?: string }[];
	correct: number;
}

async function addQuestion(
	page: Page,
	number: number,
	question: QuestionInput,
): Promise<void> {
	await page.getByRole("button", { name: "Ajouter une question" }).click();
	const form = page.locator("div.element-card form");
	await form
		.getByLabel("Type de question")
		.selectOption({ label: question.kind });
	await form
		.getByLabel("Élément source")
		.selectOption({ label: question.source });
	for (const [index, choice] of question.choices.entries()) {
		if (index >= 2) {
			await form.getByRole("button", { name: "Ajouter un choix" }).click();
		}
		const field = form.getByLabel(`Choix ${index + 1}`, { exact: true });
		if (choice.element) {
			await field.selectOption({ label: choice.element });
		} else {
			await field.fill(choice.text ?? "");
		}
	}
	await form
		.getByRole("radio", { name: `Bonne réponse : choix ${question.correct}` })
		.check();
	await form.getByRole("button", { name: "Enregistrer" }).click();
	await expect(
		page.getByText(`Question ${number}`, { exact: true }),
	).toBeVisible();
}

async function publish(page: Page): Promise<void> {
	const toggle = page.getByRole("group", { name: "Statut du cours" });
	await toggle.getByRole("button", { name: "Publié" }).click();
	await expect(toggle.getByRole("button", { name: "Publié" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);
}

/** Where the page's one audio player reads from: the API, for a course not downloaded. */
async function audioSource(page: Page): Promise<string> {
	const audio = page.locator("audio");
	await expect(audio).toHaveAttribute("src", /^\/api\/v1\/audios\//);
	return (await audio.getAttribute("src")) ?? "";
}

test("the super admin writes and publishes a darija course and an islam course", async ({
	page,
	browser,
}) => {
	test.slow();
	await signIn(page, env.superAdmin);

	await newCourse(page, { title: darija, kind: "Arabe", variant: "Darija" });
	await addSectionAndLesson(page, "Les salutations", "Bonjour");

	await page.getByRole("button", { name: "Lettre", exact: true }).click();
	await page.getByLabel("Lettre", { exact: true }).fill("ب");
	await page.getByLabel("Nom").fill("Ba");
	await page.getByLabel("Isolée").fill("ب");
	await page.getByLabel("Initiale").fill("بـ");
	await page.getByLabel("Médiane").fill("ـبـ");
	await page.getByLabel("Finale").fill("ـب");
	await page.getByRole("button", { name: "Enregistrer" }).click();
	await uploadAudio(elementCard(page, 1), "ba.wav");
	await expect(elementCard(page, 1).locator(".element-card__audio")).toHaveText(
		"Audio",
	);

	await page.getByRole("button", { name: "Phrase", exact: true }).click();
	const draft = page.locator("div.element-card");
	await draft.getByLabel("Arabe").fill("واش راك؟");
	await draft.getByLabel("Traduction").fill("Comment vas-tu ?");
	await draft.getByLabel("Translittération (facultatif)").fill("wach rak?");
	await draft.getByRole("button", { name: "Enregistrer" }).click();
	await recordAudio(elementCard(page, 2));
	await expect(elementCard(page, 2).locator(".element-card__audio")).toHaveText(
		"Audio",
	);

	await openQuizFromLesson(page);
	const letter = "ب · Ba";
	const phrase = "واش راك؟ · Comment vas-tu ?";
	await addQuestion(page, 1, {
		kind: "Audio → texte",
		source: letter,
		choices: [{ text: "ت" }, { text: "ب" }, { text: "ث" }],
		correct: 2,
	});
	await addQuestion(page, 2, {
		kind: "Texte → audio",
		source: phrase,
		choices: [{ element: phrase }, { element: letter }],
		correct: 1,
	});
	await addQuestion(page, 3, {
		kind: "Texte → traduction",
		source: phrase,
		choices: [{ text: "Où vas-tu ?" }, { text: "Comment vas-tu ?" }],
		correct: 2,
	});
	await addQuestion(page, 4, {
		kind: "Audio → traduction",
		source: phrase,
		choices: [{ text: "Comment vas-tu ?" }, { text: "Qui es-tu ?" }],
		correct: 1,
	});
	await page.getByRole("link", { name: "Retour" }).click();
	await expect(
		page.getByRole("link", { name: "Quiz · 4 questions" }),
	).toBeVisible();
	await publish(page);

	await newCourse(page, { title: islam, kind: "Islam" });
	await addSectionAndLesson(page, "La prière", "Al-Fatiha");
	await expect(
		page.getByRole("button", { name: "Lettre", exact: true }),
	).toHaveCount(0);
	await page.getByRole("button", { name: "Verset", exact: true }).click();
	await page.getByLabel("Sourate").fill("1");
	await page.getByLabel("Verset", { exact: true }).fill("1");
	await page.getByLabel("Texte, lecture Warsh").fill("بِسْمِ اِ۬للَّهِ اِ۬لرَّحْمَٰنِ اِ۬لرَّحِيمِ");
	await page
		.getByLabel("Traduction")
		.fill("Au nom d'Allah, le Tout Miséricordieux, le Très Miséricordieux.");
	await page.getByRole("button", { name: "Enregistrer" }).click();
	await uploadAudio(elementCard(page, 1), "fatiha-1.wav");

	await openQuizFromLesson(page);
	await addQuestion(page, 1, {
		kind: "Texte → traduction",
		source:
			"1:1 · Au nom d'Allah, le Tout Miséricordieux, le Très Miséricordieux.",
		choices: [
			{ text: "Louange à Allah, Seigneur des mondes." },
			{
				text: "Au nom d'Allah, le Tout Miséricordieux, le Très Miséricordieux.",
			},
		],
		correct: 2,
	});
	await publish(page);

	const learner = await browser.newContext({ baseURL: env.baseUrl });
	const learnerPage = await learner.newPage();
	await signUp(learnerPage, newCredentials("reader"));
	await expect(courseCard(learnerPage, darija)).toBeVisible();
	await expect(courseCard(learnerPage, islam)).toBeVisible();

	await courseCard(learnerPage, darija).click();
	await expect(learnerPage.getByText("1 question")).toHaveCount(0);
	await expect(learnerPage.getByText("4 questions")).toBeVisible();
	await learnerPage.getByRole("button", { name: "Commencer ce cours" }).click();
	await learnerPage.getByRole("link", { name: "Bonjour" }).click();
	await expect(learnerPage.getByText("Ba", { exact: true })).toBeVisible();
	await learnerPage.getByRole("button", { name: "Suivant" }).click();
	await expect(learnerPage.getByText("wach rak?")).toBeVisible();
	const recorded = await audioSource(learnerPage);
	const answer = await learnerPage.request.get(recorded);
	expect(answer.status()).toBe(200);
	expect(answer.headers()["content-type"]).toMatch(/^audio\/(webm|ogg)/);

	await learnerPage.goto("/");
	await courseCard(learnerPage, islam).click();
	await learnerPage.getByRole("button", { name: "Commencer ce cours" }).click();
	await learnerPage.getByRole("link", { name: "Al-Fatiha" }).click();
	await expect(learnerPage.getByText("Lecture Warsh")).toBeVisible();
	await expect(learnerPage.getByText("Sourate 1, verset 1")).toBeVisible();
	await expect(learnerPage.getByText(/^بِسْمِ/)).toHaveAttribute("dir", "rtl");
	const file = await learnerPage.request.get(await audioSource(learnerPage));
	expect(file.headers()["content-type"]).toBe("audio/wav");
	expect(Buffer.compare(await file.body(), toneWav())).toBe(0);
	await learner.close();
});
