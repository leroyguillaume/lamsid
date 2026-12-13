import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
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

describe("catalogue", () => {
	it("sorts the courses into in progress, completed and to start", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const alphabet = alphabetCourse();
		const darija = darijaCourse();
		const fatiha = fatihaCourse();
		publish(fake, alphabet, darija, fatiha);
		const today = localDate(new Date());
		fake.enrollments.set(alphabet.course.id, {
			enrolledAt: "2026-12-01T10:00:00Z",
			completedAt: null,
		});
		fake.enrollments.set(fatiha.course.id, {
			enrolledAt: "2026-12-01T10:00:00Z",
			completedAt: "2026-12-02T10:00:00Z",
		});
		fake.attempts.set("a1", {
			id: "a1",
			sectionId: alphabet.sections[0]?.id ?? "",
			score: 5,
			questionCount: 5,
			completedAt: `${today}T08:00:00Z`,
			localDate: today,
			xp: 50,
			recordedAt: "",
		});
		renderApp("/");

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
			group(fr.catalogue.completed).getByRole("link", { name: /Al-Fâtiha/ }),
		).toHaveTextContent(fr.catalogue.done);
		expect(
			group(fr.catalogue.toStart).getByRole("link", {
				name: /Darija algérienne/,
			}),
		).toHaveAttribute("href", `/courses/${darija.course.id}`);
		expect(screen.getByText("50 XP")).toBeInTheDocument();
		expect(
			screen.getByRole("img", { name: "Série de 1 jour" }),
		).toBeInTheDocument();
	});

	it("says when no course is published", async () => {
		signedIn(fakeApi());
		renderApp("/");

		expect(await screen.findByText(fr.catalogue.empty)).toBeInTheDocument();
	});
});
