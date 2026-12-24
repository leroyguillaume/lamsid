import { expect, type Page, test } from "@playwright/test";
import { Api, newCredentials } from "./support/api";
import { type SeededCourse, seedDarijaCourse } from "./support/course";
import { courseCard, openCategory, signUp } from "./support/learner";

// What a 360 × 800 phone leaves an installed app between its system bars.
test.use({ viewport: { width: 360, height: 740 } });

let course: SeededCourse;

test.beforeAll(async () => {
	const admin = await Api.superAdmin();
	course = await seedDarijaCourse(admin, 1);
	await admin.dispose();
});

/** How many pixels the page is taller than the screen. */
function verticalOverflow(page: Page): Promise<number> {
	return page.evaluate(
		() => document.documentElement.scrollHeight - window.innerHeight,
	);
}

test("the catalogue fits a phone's screen", async ({ page }) => {
	await signUp(page, newCredentials("catalogue-layout"));

	await expect(page.getByRole("link", { name: "Islam" })).toBeVisible();

	expect(await verticalOverflow(page)).toBe(0);
});

test("a short lesson fits a phone's screen under the offline banner", async ({
	page,
	context,
}) => {
	const lessonTitle = course.sections[0]?.lessonTitle ?? "";
	await signUp(page, newCredentials("lesson-layout"));
	await openCategory(page, "Darija algérienne");
	await courseCard(page, course.title).click();
	await page.getByRole("button", { name: "Commencer ce cours" }).click();
	await expect(page.getByRole("heading", { name: lessonTitle })).toBeVisible();

	await context.setOffline(true);

	await expect(page.getByText("Hors ligne", { exact: true })).toBeVisible();
	expect(await verticalOverflow(page)).toBe(0);
});
