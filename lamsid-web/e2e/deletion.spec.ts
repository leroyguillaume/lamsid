import { expect, type Page, test } from "@playwright/test";
import { Api, newCredentials } from "./support/api";
import { seedDarijaCourse } from "./support/course";
import { env } from "./support/env";
import {
	answerQuiz,
	courseCard,
	keepQuizOrder,
	openCategory,
	readLesson,
	signIn,
	signUp,
} from "./support/learner";

/** How many packages and audios the app keeps in its IndexedDB database. */
function storedCounts(
	page: Page,
): Promise<{ packages: number; audios: number }> {
	return page.evaluate(
		() =>
			new Promise((resolve, reject) => {
				const open = indexedDB.open("lamsid");
				open.onerror = () => reject(open.error);
				open.onsuccess = () => {
					const tx = open.result.transaction(["packages", "audios"]);
					const packages = tx.objectStore("packages").count();
					const audios = tx.objectStore("audios").count();
					tx.oncomplete = () => {
						resolve({ packages: packages.result, audios: audios.result });
						open.result.close();
					};
				};
			}),
	);
}

test("a deleted course leaves the learner's catalogue and device, and the XP earned in it stays", async ({
	page,
	context,
	browser,
}) => {
	const admin = await Api.superAdmin();
	const course = await seedDarijaCourse(admin, 1);
	const [section] = course.sections;
	if (!section) {
		throw new Error("the seeded course has a section");
	}
	const account = newCredentials("deleted");
	await keepQuizOrder(page);
	await signUp(page, account);

	await openCategory(page, "Darija algérienne");
	await courseCard(page, course.title).click();
	await page.getByRole("button", { name: "Commencer ce cours" }).click();
	await page.getByRole("link", { name: "Quitter la leçon" }).click();
	await page
		.getByRole("button", { name: "Télécharger pour hors ligne" })
		.click();
	await expect(page.getByText(/^Disponible hors ligne · /)).toBeVisible();
	await page.getByRole("link", { name: section.lessonTitle }).click();
	await readLesson(page, 2, "Passer au quiz");
	await answerQuiz(page, section.questions, 4);
	await expect(
		page.getByRole("heading", { name: "Quiz réussi" }),
	).toBeVisible();
	const learner = await Api.signIn(account);
	await expect.poll(async () => (await learner.gamification()).xp).toBe(50);

	// A second pass, made offline, waits in the queue while the course goes.
	await page.getByRole("link", { name: "Retour au cours" }).click();
	await context.setOffline(true);
	await page.getByRole("link", { name: section.lessonTitle }).click();
	await readLesson(page, 2, "Passer au quiz");
	await answerQuiz(page, section.questions, 4);
	await expect(page.getByText("1 résultat à envoyer")).toBeVisible();

	const root = await browser.newContext({ baseURL: env.baseUrl });
	const rootPage = await root.newPage();
	await signIn(rootPage, env.superAdmin);
	await rootPage.goto(`/admin/courses/${course.id}`);
	await rootPage.getByRole("button", { name: "Supprimer le cours" }).click();
	const confirm = rootPage.getByRole("alertdialog");
	await expect(confirm).toContainText(`Supprimer « ${course.title} » ?`);
	await expect(confirm).toContainText("C'est définitif");
	await expect(confirm).toContainText("les élèves y perdent leur progression");
	await confirm.getByRole("button", { name: "Supprimer" }).click();
	await expect(rootPage).toHaveURL(/\/admin$/);
	await root.close();
	const gone = await admin.context.get(`v1/courses/${course.id}`);
	expect(gone.status()).toBe(404);
	await admin.dispose();

	await context.setOffline(false);
	await expect(page.getByText("1 résultat à envoyer")).toHaveCount(0);
	await page.goto("/");
	await expect(page.getByRole("heading", { name: "Cours" })).toBeVisible();
	await expect(page.getByText("50 XP", { exact: true })).toBeVisible();
	await openCategory(page, "Darija algérienne");
	await expect(page.getByRole("main")).toBeVisible();
	await expect(courseCard(page, course.title)).toHaveCount(0);
	expect((await learner.gamification()).xp).toBe(50);
	expect((await learner.enrollments()).items).toEqual([]);
	await learner.dispose();

	await page.goto("/downloads");
	await expect(page.getByText("Aucun cours téléchargé.")).toBeVisible();
	expect(await storedCounts(page)).toEqual({ packages: 0, audios: 0 });
});
