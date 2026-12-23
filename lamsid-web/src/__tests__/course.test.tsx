import { screen, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";
import { fr } from "@/i18n/fr";
import { writeStoredUser } from "@/session/storedUser";
import { alphabetCourse } from "@/test/fixtures";
import { publish, renderApp, signedIn } from "@/test/render";
import { fakeApi, server } from "@/test/server";

function sectionItem(title: string): HTMLElement {
	return screen
		.getByRole("heading", { level: 2, name: title })
		.closest("li") as HTMLElement;
}

describe("course page", () => {
	it("opens the first section and locks the others, saying what unlocks the next", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		const [first, second, third] = course.sections;
		renderApp(`/courses/${course.course.id}`);

		await screen.findByRole("heading", { level: 1, name: "Alphabet arabe" });
		const open = within(sectionItem(first?.title ?? ""));
		expect(open.getByRole("link", { name: "Alif" })).toHaveAttribute(
			"href",
			`/lessons/${first?.lessons[0]?.id}`,
		);
		expect(open.getByRole("link", { name: /Quiz de section/ })).toHaveAttribute(
			"href",
			`/sections/${first?.id}/quiz`,
		);
		const locked = within(sectionItem(second?.title ?? ""));
		expect(
			locked.getByRole("img", { name: fr.course.section.locked }),
		).toBeInTheDocument();
		expect(
			locked.getByText("Réussis le quiz de la section 1 (80 %)"),
		).toBeInTheDocument();
		expect(locked.queryByRole("link")).not.toBeInTheDocument();
		expect(
			within(sectionItem(third?.title ?? "")).queryByText(/Réussis/),
		).not.toBeInTheDocument();
	});

	it("opens every section before one passed", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		fake.enrollments.set(course.course.id, {
			enrolledAt: "2026-12-01T10:00:00Z",
			completedAt: null,
		});
		fake.attempts.set("a", {
			id: "a",
			sectionId: course.sections[2]?.id ?? "",
			score: 5,
			questionCount: 5,
			completedAt: "2026-12-02T10:00:00Z",
			localDate: "2026-12-02",
			xp: 50,
			recordedAt: "",
		});
		renderApp(`/courses/${course.course.id}`);

		await screen.findByText("1 / 3 sections");
		expect(
			screen.queryByRole("img", { name: fr.course.section.locked }),
		).not.toBeInTheDocument();
		expect(
			within(sectionItem(course.sections[2]?.title ?? "")).getByRole("img", {
				name: fr.course.section.passed,
			}),
		).toBeInTheDocument();
	});

	it("enrolls the learner and opens the first lesson", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		const { user } = renderApp(`/courses/${course.course.id}`);

		await user.click(
			await screen.findByRole("button", { name: fr.course.enroll }),
		);

		expect(
			await screen.findByRole("heading", { level: 1, name: "Alif" }),
		).toBeInTheDocument();
		expect(fake.enrollments.has(course.course.id)).toBe(true);
	});

	it("stays on the course, now started, when its first section has no lesson", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		for (const section of course.sections) {
			section.lessons = [];
		}
		publish(fake, course);
		const { user } = renderApp(`/courses/${course.course.id}`);

		await user.click(
			await screen.findByRole("button", { name: fr.course.enroll }),
		);

		expect(await screen.findByText("0 / 3 sections")).toBeInTheDocument();
	});

	it.each([
		{
			failure: "the server fails",
			respond: () => new HttpResponse(null, { status: 500 }),
			message: fr.errors.server,
		},
		{
			failure: "the network drops",
			respond: () => HttpResponse.error(),
			message: fr.errors.offline,
		},
	])(
		"says why the course did not start when $failure",
		async ({ respond, message }) => {
			const fake = fakeApi();
			signedIn(fake);
			const course = alphabetCourse();
			publish(fake, course);
			server.use(http.put("*/api/v1/users/me/enrollments/:courseId", respond));
			const { user } = renderApp(`/courses/${course.course.id}`);

			await user.click(
				await screen.findByRole("button", { name: fr.course.enroll }),
			);

			expect(await screen.findByRole("alert")).toHaveTextContent(message);
			expect(
				screen.getByRole("button", { name: fr.course.enroll }),
			).toBeEnabled();
		},
	);

	it("downloads the course, then says when an update is available", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		const { user, unmount } = renderApp(`/courses/${course.course.id}`);

		await user.click(
			await screen.findByRole("button", { name: fr.offline.download }),
		);

		expect(
			await screen.findByText(/Disponible hors ligne · \d/),
		).toBeInTheDocument();
		unmount();

		course.course.packageVersion = 2;
		course.version = 2;
		renderApp(`/courses/${course.course.id}`);

		expect(
			await screen.findByText(fr.course.updateAvailable),
		).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: fr.offline.update }));
		expect(
			await screen.findByText(/Disponible hors ligne · \d/),
		).toBeInTheDocument();
	});

	it("opens offline from the downloaded package", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		const { user, unmount } = renderApp(`/courses/${course.course.id}`);
		await user.click(
			await screen.findByRole("button", { name: fr.offline.download }),
		);
		await screen.findByText(/Disponible hors ligne · \d/);
		unmount();

		vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
		renderApp(`/courses/${course.course.id}`);

		expect(
			await screen.findByRole("heading", { level: 1, name: "Alphabet arabe" }),
		).toBeInTheDocument();
		expect(screen.getByRole("link", { name: "Alif" })).toBeInTheDocument();
	});

	it("says when it is offline and not downloaded", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		writeStoredUser(fake.session);
		vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
		renderApp(`/courses/${course.course.id}`);

		expect(await screen.findByRole("alert")).toHaveTextContent(
			fr.errors.offlineNotDownloaded,
		);
	});
});
