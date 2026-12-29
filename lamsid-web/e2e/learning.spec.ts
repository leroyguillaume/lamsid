import { expect, test } from "@playwright/test";
import type { DailyQuiz } from "@/api/types";
import { Api, attempt, newCredentials } from "./support/api";
import { type SeededCourse, seedDarijaCourse } from "./support/course";
import {
	answerQuiz,
	courseCard,
	keepQuizOrder,
	openCategory,
	readLesson,
	signUp,
} from "./support/learner";

let course: SeededCourse;

test.beforeAll(async () => {
	const admin = await Api.superAdmin();
	course = await seedDarijaCourse(admin, 2);
	await admin.dispose();
});

test("a learner fails a quiz, passes it, and moves on to the next section", async ({
	page,
}) => {
	const [first, second] = course.sections;
	if (!first || !second) {
		throw new Error("the seeded course has two sections");
	}
	await keepQuizOrder(page);
	await signUp(page, newCredentials("learner"));

	await openCategory(page, "Darija algérienne");
	await courseCard(page, course.title).click();
	await expect(page.getByRole("heading", { name: course.title })).toBeVisible();
	await expect(
		page.getByText("Réussis le quiz de la section 1 (80 %)"),
	).toBeVisible();
	await expect(
		page.getByRole("link", { name: second.lessonTitle }),
	).toHaveCount(0);

	await page.getByRole("button", { name: "Commencer ce cours" }).click();
	await expect(
		page.getByRole("heading", { name: first.lessonTitle }),
	).toBeVisible();
	await expect(page.getByText("Ba", { exact: true })).toBeVisible();
	await readLesson(page, 2, "Passer au quiz");

	// 3 right out of 4 is 75 %: below the 80 % pass mark.
	await answerQuiz(page, first.questions, 3);
	await expect(
		page.getByRole("heading", { name: "Pas encore réussi" }),
	).toBeVisible();
	await expect(page.getByText("3 / 4")).toBeVisible();
	await expect(page.getByText("+0 XP")).toBeVisible();

	await page.getByRole("button", { name: "Réessayer" }).click();
	await answerQuiz(page, first.questions, 4);
	await expect(
		page.getByRole("heading", { name: "Quiz réussi" }),
	).toBeVisible();
	await expect(page.getByText("+50 XP")).toBeVisible();
	await expect(page.getByText("50 XP au total")).toBeVisible();
	await expect(page.getByText("Première section réussie")).toBeVisible();
	await expect(page.getByText("Section 2 débloquée")).toBeVisible();

	await page.getByRole("link", { name: "Retour au cours" }).click();
	await expect(page.getByText("1 / 2 sections")).toBeVisible();
	await expect(page.getByText("Quiz réussi").first()).toBeVisible();
	await expect(
		page.getByRole("link", { name: second.lessonTitle }),
	).toBeVisible();

	// A section passed again earns 10 XP, and no badge.
	await page
		.getByRole("link", { name: /^Quiz de section/ })
		.first()
		.click();
	await answerQuiz(page, first.questions, 4);
	await expect(page.getByText("+10 XP")).toBeVisible();
	await expect(page.getByText("60 XP au total")).toBeVisible();
	await expect(page.getByText("Nouveau badge")).toHaveCount(0);
	await page.getByRole("link", { name: "Retour au cours" }).click();

	await page.getByRole("link", { name: "Retour" }).click();
	await expect(
		page.getByRole("heading", { level: 1, name: "Darija algérienne" }),
	).toBeVisible();
	await page.getByRole("link", { name: "Retour" }).click();
	await expect(page.getByText("60 XP")).toBeVisible();
	await expect(page.getByLabel("Série de 1 jour")).toBeVisible();

	await page
		.getByRole("navigation", { name: "Navigation" })
		.getByRole("link", { name: "Profil" })
		.click();
	await expect(page.getByText("Badges · 1 / 5")).toBeVisible();
	const stats = page.locator(".stat");
	await expect(stats.filter({ hasText: "jours de suite" })).toContainText("1");
	await expect(stats.filter({ hasText: "XP" })).toContainText("60");
	await expect(page.getByText("Première section réussie")).toBeVisible();
	await expect(
		page.getByText("Série de 7 jours (pas encore obtenu)"),
	).toBeVisible();
});

test("a section passed further on opens every section before it", async ({
	page,
}) => {
	const account = newCredentials("skipper");
	await signUp(page, account);
	const learner = await Api.signIn(account);
	const last = course.sections[1];
	if (!last) {
		throw new Error("the seeded course has two sections");
	}
	await learner.sendAttempts([attempt(last.id, last.questions.length)]);
	await learner.dispose();

	await page.reload();
	await openCategory(page, "Darija algérienne");
	await courseCard(page, course.title).click();
	await expect(page.getByText("1 / 2 sections")).toBeVisible();
	await expect(page.getByLabel("Verrouillée")).toHaveCount(0);
	for (const section of course.sections) {
		await expect(
			page.getByRole("link", { name: section.lessonTitle }),
		).toBeVisible();
	}
});

test("a passed section opens the daily quiz of its category, which earns its XP once a day", async ({
	page,
}) => {
	const [first] = course.sections;
	if (!first) {
		throw new Error("the seeded course has a section");
	}
	const account = newCredentials("daily");
	await keepQuizOrder(page);
	await signUp(page, account);
	const learner = await Api.signIn(account);
	await learner.sendAttempts([attempt(first.id, first.questions.length)]);
	await learner.dispose();
	const dailyQuiz = page.getByRole("link", { name: /^Quiz du jour/ });
	const takeDailyQuiz = async () => {
		const drawn = page.waitForResponse("**/daily-quizzes/darija");
		await dailyQuiz.click();
		const { questions } = (await (await drawn).json()) as DailyQuiz;
		const scripted = questions.flatMap((question) =>
			first.questions.filter(({ kind }) => kind === question.kind),
		);
		expect(scripted).toHaveLength(first.questions.length);
		await answerQuiz(page, scripted, scripted.length);
	};
	await page.reload();
	await openCategory(page, "Darija algérienne");

	await takeDailyQuiz();
	await expect(page.getByText("+10 XP")).toBeVisible();
	await expect(page.getByText("60 XP au total")).toBeVisible();
	await page.getByRole("link", { name: "Retour aux cours" }).click();
	await expect(dailyQuiz).toContainText("Fait");

	await takeDailyQuiz();
	await expect(page.getByText("+0 XP")).toBeVisible();
	await expect(page.getByText("60 XP au total")).toBeVisible();
});

test("each attempt deals the questions and their choices anew", async ({
	page,
}) => {
	const [first] = course.sections;
	if (!first) {
		throw new Error("the seeded course has a section");
	}
	await signUp(page, newCredentials("shuffled"));
	const deals = new Set<string>();
	// The first screen is one of 7, the audio question's at 1 in 4 since its choices
	// are labelled by position: 8 identical deals in a row happen 2 times in 100,000.
	for (let attempt = 0; attempt < 8; attempt++) {
		await page.goto(`/sections/${first.id}/quiz`);
		await expect(page.getByText(`1 / ${first.questions.length}`)).toBeVisible();
		const prompt = await page.getByRole("heading", { level: 1 }).textContent();
		const choices = await page.locator("ul.choices button").allTextContents();
		deals.add(`${prompt}|${choices.join("|")}`);
	}
	expect(deals.size).toBeGreaterThan(1);
});
