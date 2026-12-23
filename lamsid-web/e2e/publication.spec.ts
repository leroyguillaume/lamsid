import { expect, type Page, test } from "@playwright/test";
import { Api, attempt, newCredentials } from "./support/api";
import { type SeededCourse, seedDarijaCourse } from "./support/course";
import { env } from "./support/env";
import { courseCard, openCategory, signUp } from "./support/learner";

let admin: Api;

test.beforeAll(async () => {
	admin = await Api.superAdmin();
});

test.afterAll(async () => {
	await admin.dispose();
});

/** Signs a learner up in the page, and passes every section of the course through the API. */
async function completedBy(page: Page, course: SeededCourse): Promise<void> {
	const account = newCredentials("finisher");
	await signUp(page, account);
	const learner = await Api.signIn(account);
	await learner.sendAttempts(
		course.sections.map((section) =>
			attempt(section.id, section.questions.length),
		),
	);
	expect((await learner.enrollment(course.id)).completedAt).not.toBeNull();
	await learner.dispose();
	await openCategory(page, "Darija algérienne");
}

function group(page: Page, name: string) {
	return page.locator("section.group").filter({
		has: page.getByRole("heading", { name, exact: true }),
	});
}

test("a course back to draft leaves the catalogue", async ({
	page,
	browser,
}) => {
	const course = await seedDarijaCourse(admin, 1);
	await completedBy(page, course);
	await expect(courseCard(group(page, "Terminés"), course.title)).toBeVisible();

	const newcomer = await browser.newContext({ baseURL: env.baseUrl });
	const other = await newcomer.newPage();
	await signUp(other, newCredentials("newcomer"));
	await openCategory(other, "Darija algérienne");
	await expect(
		courseCard(group(other, "À commencer"), course.title),
	).toBeVisible();

	await admin.setStatus(course.id, "draft");
	await other.reload();
	await expect(other.getByRole("main")).toBeVisible();
	await expect(courseCard(other, course.title)).toHaveCount(0);
	await other.goto(`/courses/${course.id}`);
	await expect(other.getByText("Introuvable.")).toBeVisible();
	await newcomer.close();

	await page.reload();
	await expect(page.getByRole("main")).toBeVisible();
	await expect(courseCard(page, course.title)).toHaveCount(0);
});

test("a completed course stays completed when it comes back published, even changed", async ({
	page,
}) => {
	const course = await seedDarijaCourse(admin, 1);
	await completedBy(page, course);
	await expect(courseCard(group(page, "Terminés"), course.title)).toBeVisible();

	await admin.setStatus(course.id, "draft");
	const added = await admin.createSection(course.id, "Section ajoutée");
	const lesson = await admin.createLesson(added.id, "Leçon ajoutée");
	await admin.createElement(lesson.id, {
		kind: "text",
		body: "Un paragraphe.",
	});
	await admin.setStatus(course.id, "published");

	await page.reload();
	const card = courseCard(group(page, "Terminés"), course.title);
	await expect(card).toBeVisible();
	await expect(card.getByText("Fait")).toBeVisible();
	await page
		.getByRole("navigation", { name: "Navigation" })
		.getByRole("link", { name: "Profil" })
		.click();
	await expect(page.getByText("cours terminé", { exact: true })).toBeVisible();
	await expect(page.getByText("Premier cours terminé")).toBeVisible();
});
