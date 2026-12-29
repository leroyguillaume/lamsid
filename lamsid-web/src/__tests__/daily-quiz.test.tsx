import { screen, waitFor } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CoursePackage } from "@/api/types";
import { fr } from "@/i18n/fr";
import { pendingAttempts } from "@/offline/attempts";
import { downloadCourse } from "@/offline/packages";
import type { FakeApi } from "@/test/fakeApi";
import { darijaCourse } from "@/test/fixtures";
import { publish, renderApp, setOnline, signedIn } from "@/test/render";
import { fakeApi, server } from "@/test/server";

const CATEGORY = "/categories/darija";
const DAILY_QUIZ = `${CATEGORY}/daily-quiz`;

beforeEach(() => {
	// A generator stuck at its top keeps the order as written: the fixtures'
	// first choice is the correct one.
	vi.spyOn(Math, "random").mockReturnValue(0.999_999);
});

/** A learner who passed the only section of a published darija course. */
function learnerWithPassedSection(): { fake: FakeApi; course: CoursePackage } {
	const fake = fakeApi();
	signedIn(fake);
	const course = darijaCourse();
	publish(fake, course);
	const attempt = {
		id: crypto.randomUUID(),
		sectionId: course.sections[0]?.id ?? "",
		score: 2,
		questionCount: 2,
		completedAt: "2026-12-01T12:00:00Z",
		localDate: "2026-12-01",
	};
	fake.attempts.set(attempt.id, { ...attempt, xp: 50, recordedAt: "" });
	fake.enrollments.set(course.course.id, {
		enrolledAt: "2026-12-01T11:00:00Z",
		completedAt: "2026-12-01T12:00:00Z",
	});
	return { fake, course };
}

async function takeQuiz(user: UserEvent, choices: string[]) {
	for (const choice of choices) {
		await user.click(await screen.findByRole("button", { name: choice }));
		await user.click(screen.getByRole("button", { name: fr.quiz.validate }));
		await user.click(screen.getByRole("button", { name: fr.quiz.continue }));
	}
}

const RIGHT = ["Comment vas-tu ?", "Merci"];
const WRONG = ["Où vas-tu ?", "Bonjour"];

describe("daily quiz", () => {
	it("is offered in a category once a section is passed", async () => {
		learnerWithPassedSection();

		renderApp(CATEGORY);

		expect(
			await screen.findByRole("link", { name: /Quiz du jour/ }),
		).toHaveAttribute("href", DAILY_QUIZ);
		expect(screen.getByText("+10 XP")).toBeInTheDocument();
	});

	it("is not offered before any section is passed", async () => {
		const fake = fakeApi();
		signedIn(fake);
		publish(fake, darijaCourse());

		renderApp(CATEGORY);

		await screen.findByText("Darija au quotidien");
		expect(
			screen.queryByRole("link", { name: /Quiz du jour/ }),
		).not.toBeInTheDocument();
	});

	it("earns 10 XP for a pass and shows as done in the category", async () => {
		const { fake } = learnerWithPassedSection();
		const { user } = renderApp(DAILY_QUIZ);
		await screen.findByText("Quiz du jour · Darija algérienne");

		await takeQuiz(user, RIGHT);

		expect(await screen.findByText("+10 XP")).toBeInTheDocument();
		expect(screen.getByText("60 XP au total")).toBeInTheDocument();
		expect([...fake.dailyAttempts.values()]).toMatchObject([
			{ category: "darija", score: 2, questionCount: 2, xp: 10 },
		]);
		await user.click(
			screen.getByRole("link", { name: fr.result.backToCategory }),
		);
		expect(
			await screen.findByRole("link", { name: /Quiz du jour\s*Fait/ }),
		).toBeInTheDocument();
	});

	it("draws the questions again on a retry", async () => {
		const { fake } = learnerWithPassedSection();
		const { user } = renderApp(DAILY_QUIZ);
		await takeQuiz(user, WRONG);

		await user.click(await screen.findByRole("button", { name: "Réessayer" }));

		expect(await screen.findByText("1 / 2")).toBeInTheDocument();
		expect(
			fake.requests.filter((r) => r.startsWith("GET /v1/users/me/daily-")),
		).toHaveLength(2);
	});

	it("draws from the downloaded courses offline and sends the attempt later", async () => {
		const { fake, course } = learnerWithPassedSection();
		await downloadCourse(course.course.id);
		const { user } = renderApp(CATEGORY);
		const link = await screen.findByRole("link", { name: /Quiz du jour/ });
		const online = server.listHandlers();
		server.resetHandlers(http.all("*", () => HttpResponse.error()));
		setOnline(false);

		await user.click(link);
		await takeQuiz(user, RIGHT);

		expect(await screen.findByText(fr.result.pending)).toBeInTheDocument();
		expect(screen.getByText("+10 XP")).toBeInTheDocument();
		expect(await pendingAttempts()).toHaveLength(1);
		server.resetHandlers(...online);
		setOnline(true);
		await waitFor(() => expect(fake.dailyAttempts.size).toBe(1));
		await waitFor(async () => expect(await pendingAttempts()).toEqual([]));
	});

	it("says the courses are not downloaded when offline without them", async () => {
		learnerWithPassedSection();
		const { user } = renderApp(CATEGORY);
		const link = await screen.findByRole("link", { name: /Quiz du jour/ });
		server.resetHandlers(http.all("*", () => HttpResponse.error()));
		setOnline(false);

		await user.click(link);

		expect(await screen.findByRole("alert")).toHaveTextContent(
			fr.errors.offlineNotDownloaded,
		);
	});
});
