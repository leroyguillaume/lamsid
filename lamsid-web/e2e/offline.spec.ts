import { expect, type Request, test } from "@playwright/test";
import {
	Api,
	type CreateQuizAttemptsRequest,
	newCredentials,
} from "./support/api";
import { type SeededCourse, seedDarijaCourse } from "./support/course";
import {
	answerQuiz,
	courseCard,
	keepQuizOrder,
	openCategory,
	readLesson,
	signUp,
} from "./support/learner";

let admin: Api;
let course: SeededCourse;

test.beforeAll(async () => {
	admin = await Api.superAdmin();
	course = await seedDarijaCourse(admin, 1);
});

test.afterAll(async () => {
	await admin.dispose();
});

/** The ids of the attempts a batch the API answered carried. */
async function sentAttemptIds(request: Request): Promise<string[]> {
	if (
		request.method() !== "POST" ||
		!request.url().endsWith("/api/v1/users/me/quiz-attempts")
	) {
		return [];
	}
	const response = await request.response();
	if (!response?.ok()) {
		return [];
	}
	const body = request.postDataJSON() as CreateQuizAttemptsRequest;
	return body.attempts.map((attempt) => attempt.id);
}

test("a learner downloads a course, takes its quiz offline, and the attempt is synced once", async ({
	page,
	context,
}) => {
	const [section] = course.sections;
	if (!section) {
		throw new Error("the seeded course has a section");
	}
	const account = newCredentials("offline");
	const sent: string[] = [];
	page.on("requestfinished", (request) => {
		void sentAttemptIds(request).then((ids) => sent.push(...ids));
	});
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

	await context.setOffline(true);
	await expect(page.getByText("Hors ligne", { exact: true })).toBeVisible();
	await page.getByRole("link", { name: section.lessonTitle }).click();
	await expect(page.getByText("Ba", { exact: true })).toBeVisible();
	await expect(page.locator("audio")).toHaveAttribute("src", /^blob:/);
	await readLesson(page, 2, "Passer au quiz");
	await answerQuiz(page, section.questions, 4);
	await expect(
		page.getByRole("heading", { name: "Quiz réussi" }),
	).toBeVisible();
	await expect(
		page.getByText("Hors ligne · résultat envoyé au retour du réseau"),
	).toBeVisible();
	await expect(page.getByText("1 résultat à envoyer")).toBeVisible();
	await page.getByRole("link", { name: "Retour au cours" }).click();
	await expect(page.getByText("1 / 1 sections")).toBeVisible();
	expect(sent).toEqual([]);

	await context.setOffline(false);
	await expect(page.getByText("1 résultat à envoyer")).toHaveCount(0);
	await expect.poll(() => sent.length).toBe(1);

	const learner = await Api.signIn(account);
	const progress = await learner.enrollment(course.id);
	expect(progress.sections[0]?.passedAt).not.toBeNull();
	expect((await learner.gamification()).xp).toBe(50);

	// A restart sends the queue again: nothing is left in it to send.
	await page.reload();
	await expect(page.getByText("1 / 1 sections")).toBeVisible();
	expect(sent).toHaveLength(1);
	expect((await learner.gamification()).xp).toBe(50);
	await learner.dispose();

	await admin.renameLesson(section.lessonId, "Leçon revue");
	await page.reload();
	await expect(page.getByText("Mise à jour disponible")).toBeVisible();
	await page.getByRole("button", { name: "Mettre à jour" }).click();
	await expect(page.getByText(/^Disponible hors ligne · /)).toBeVisible();

	await context.setOffline(true);
	await page.getByRole("link", { name: "Leçon revue" }).click();
	await expect(
		page.getByRole("heading", { name: "Leçon revue" }),
	).toBeVisible();
	await context.setOffline(false);
});
