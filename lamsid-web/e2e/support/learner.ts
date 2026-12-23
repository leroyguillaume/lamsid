import { expect, type Locator, type Page } from "@playwright/test";
import type { Credentials } from "./api";
import type { Pick, ScriptedQuestion } from "./course";
import { verificationCode } from "./mailbox";

/**
 * Makes every shuffle of the app an identity, so that questions and choices show
 * in the order the admin wrote them and the test knows which audio is the right
 * one. Fisher–Yates swaps item i with item floor(random * (i + 1)), which is i
 * itself while random stays just below 1.
 */
export async function keepQuizOrder(page: Page): Promise<void> {
	await page.addInitScript(() => {
		Math.random = () => 0.999_999;
	});
}

export async function signUp(page: Page, account: Credentials): Promise<void> {
	await page.goto("/sign-up");
	await page.getByLabel("E-mail").fill(account.email);
	await page.getByLabel("Mot de passe").fill(account.password);
	await page.getByRole("button", { name: "Créer mon compte" }).click();
	await expect(
		page.getByRole("heading", { name: "Vérifie ton e-mail" }),
	).toBeVisible();
	await page
		.getByLabel("Code reçu par e-mail")
		.fill(await verificationCode(account.email));
	await page.getByRole("button", { name: "Valider" }).click();
	await expect(page.getByRole("heading", { name: "Cours" })).toBeVisible();
}

export async function signIn(page: Page, account: Credentials): Promise<void> {
	await page.goto("/sign-in");
	await page.getByLabel("E-mail").fill(account.email);
	await page.getByLabel("Mot de passe").fill(account.password);
	await page.getByRole("button", { name: "Se connecter" }).click();
	await expect(
		page.getByRole("navigation", { name: "Navigation" }),
	).toBeVisible();
}

/** Opens a category from the catalogue. */
export async function openCategory(
	page: Page,
	name: "Arabe littéraire" | "Darija algérienne" | "Islam",
): Promise<void> {
	await page.getByRole("link", { name }).click();
	await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

/** The course's card in its category, or in one group of it. */
export function courseCard(scope: Page | Locator, title: string): Locator {
	return scope.getByRole("link").filter({ hasText: title });
}

async function choose(page: Page, pick: Pick): Promise<void> {
	const name = "text" in pick ? pick.text : `Audio ${pick.audio}`;
	await page.getByRole("button", { name, exact: true }).click();
}

/** Answers the quiz on screen, the first `correct` questions right and the rest wrong. */
export async function answerQuiz(
	page: Page,
	questions: readonly ScriptedQuestion[],
	correct: number,
): Promise<void> {
	for (const [index, question] of questions.entries()) {
		await expect(
			page.getByText(`${index + 1} / ${questions.length}`),
		).toBeVisible();
		await choose(page, index < correct ? question.right : question.wrong);
		await page.getByRole("button", { name: "Valider" }).click();
		await expect(
			page.getByText(index < correct ? "Bonne réponse" : "Mauvaise réponse"),
		).toBeVisible();
		await page.getByRole("button", { name: "Continuer" }).click();
	}
}

/** Steps through a lesson's elements, then follows the link its last one ends on. */
export async function readLesson(
	page: Page,
	elementCount: number,
	last: string,
): Promise<void> {
	for (let step = 1; step < elementCount; step++) {
		await expect(page.getByText(`${step} / ${elementCount}`)).toBeVisible();
		await page.getByRole("button", { name: "Suivant" }).click();
	}
	await expect(
		page.getByText(`${elementCount} / ${elementCount}`),
	).toBeVisible();
	await page.getByRole("link", { name: last }).click();
}
