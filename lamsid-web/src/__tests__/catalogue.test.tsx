import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CoursePackage } from "@/api/types";
import { fr } from "@/i18n/fr";
import { localDate } from "@/learning/dates";
import { alphabetCourse, darijaCourse, fatihaCourse } from "@/test/fixtures";
import { publish, renderApp, signedIn } from "@/test/render";
import { fakeApi } from "@/test/server";

function group(name: string) {
	return within(
		screen
			.getByRole("heading", { level: 2, name })
			.closest("section") as HTMLElement,
	);
}

function titled(course: CoursePackage, title: string): CoursePackage {
	course.course.title = title;
	return course;
}

function passedToday(sectionId: string) {
	const today = localDate(new Date());
	return {
		id: "a1",
		sectionId,
		score: 5,
		questionCount: 5,
		completedAt: `${today}T08:00:00Z`,
		localDate: today,
		xp: 50,
		recordedAt: "",
	};
}

function enrolled(completedAt: string | null = null) {
	return { enrolledAt: "2026-12-01T10:00:00Z", completedAt };
}

describe("catalogue", () => {
	it("opens on the three categories, with their courses counted", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const alphabet = alphabetCourse();
		publish(fake, alphabet, fatihaCourse());
		fake.enrollments.set(alphabet.course.id, enrolled());
		renderApp("/");

		const literary = await screen.findByRole("link", {
			name: /Arabe littéraire/,
		});

		expect(literary).toHaveAttribute("href", "/categories/literary");
		expect(literary).toHaveTextContent("1 cours · 1 en cours");
		expect(
			screen.getByRole("link", { name: /Darija algérienne/ }),
		).toHaveTextContent("Aucun cours");
		expect(screen.getByRole("link", { name: /Islam/ })).toHaveTextContent(
			"1 cours",
		);
	});

	it("shows the learner's XP and streak", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const alphabet = alphabetCourse();
		publish(fake, alphabet);
		fake.enrollments.set(alphabet.course.id, enrolled());
		fake.attempts.set("a1", passedToday(alphabet.sections[0]?.id ?? ""));
		renderApp("/");

		expect(await screen.findByText("50 XP")).toBeInTheDocument();
		expect(
			screen.getByRole("img", { name: "Série de 1 jour" }),
		).toBeInTheDocument();
	});
});

describe("category", () => {
	it("sorts its courses into in progress, to start and completed", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const started = alphabetCourse();
		const done = titled(alphabetCourse(), "Les chiffres");
		const fresh = titled(alphabetCourse(), "Les voyelles");
		publish(fake, started, done, fresh);
		fake.enrollments.set(started.course.id, enrolled());
		fake.enrollments.set(done.course.id, enrolled("2026-12-02T10:00:00Z"));
		fake.attempts.set("a1", passedToday(started.sections[0]?.id ?? ""));
		renderApp("/categories/literary");

		await screen.findByRole("heading", {
			level: 2,
			name: fr.catalogue.inProgress,
		});

		expect(
			group(fr.catalogue.inProgress).getByRole("link", {
				name: /Alphabet arabe/,
			}),
		).toHaveTextContent("1/3");
		expect(
			group(fr.catalogue.completed).getByRole("link", { name: /Les chiffres/ }),
		).toHaveTextContent(fr.catalogue.done);
		expect(
			group(fr.catalogue.toStart).getByRole("link", { name: /Les voyelles/ }),
		).toHaveAttribute("href", `/courses/${fresh.course.id}`);
	});

	it("keeps the courses in progress in the order of the catalogue", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const first = titled(alphabetCourse(), "Les voyelles");
		const second = titled(alphabetCourse(), "Les chiffres");
		publish(fake, first, second);
		fake.enrollments.set(first.course.id, enrolled());
		fake.enrollments.set(second.course.id, enrolled());

		renderApp("/categories/literary");

		await screen.findByRole("heading", {
			level: 2,
			name: fr.catalogue.inProgress,
		});
		expect(
			group(fr.catalogue.inProgress)
				.getAllByRole("link")
				.map((link) => link.getAttribute("href")),
		).toEqual([`/courses/${first.course.id}`, `/courses/${second.course.id}`]);
	});

	it("leaves out the courses of the others", async () => {
		const fake = fakeApi();
		signedIn(fake);
		publish(fake, alphabetCourse(), darijaCourse(), fatihaCourse());
		renderApp("/categories/islam");

		expect(
			await screen.findByRole("link", { name: /Al-Fâtiha/ }),
		).toBeInTheDocument();
		expect(
			screen.queryByRole("link", { name: /Alphabet arabe|Darija/ }),
		).not.toBeInTheDocument();
	});

	it("says when it has no published course", async () => {
		signedIn(fakeApi());
		renderApp("/categories/darija");

		expect(await screen.findByText(fr.catalogue.empty)).toBeInTheDocument();
	});

	it("is not found when it does not exist", async () => {
		signedIn(fakeApi());
		renderApp("/categories/latin");

		expect(
			await screen.findByRole("heading", { name: fr.notFound.title }),
		).toBeInTheDocument();
	});

	it("is where a course leads back to", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = fatihaCourse();
		publish(fake, course);
		const { user } = renderApp(`/courses/${course.course.id}`);

		await user.click(await screen.findByRole("link", { name: fr.common.back }));

		expect(
			await screen.findByRole("heading", { level: 1, name: "Islam" }),
		).toBeInTheDocument();
	});
});
