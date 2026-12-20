import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fr } from "@/i18n/fr";
import { alphabetCourse, darijaCourse, fatihaCourse } from "@/test/fixtures";
import { publish, renderApp, signedIn } from "@/test/render";
import { fakeApi } from "@/test/server";

describe("lesson", () => {
	it("shows a letter in its four forms, right to left", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		const lesson = course.sections[0]?.lessons[0];
		renderApp(`/lessons/${lesson?.id}`);

		expect(
			await screen.findByRole("heading", { level: 1, name: "Alif" }),
		).toBeInTheDocument();
		const forms = screen.getByRole("list");
		expect(forms).toHaveAttribute("dir", "rtl");
		const items = within(forms).getAllByRole("listitem");
		expect(items.map((item) => item.textContent)).toEqual([
			`ا${fr.lesson.forms.isolated}`,
			`اـ${fr.lesson.forms.initial}`,
			`ـاـ${fr.lesson.forms.medial}`,
			`ـا${fr.lesson.forms.final}`,
		]);
		const glyph = within(items[0] as HTMLElement).getByText("ا");
		expect(glyph).toHaveAttribute("lang", "ar");
		expect(glyph).toHaveAttribute("dir", "rtl");
	});

	it("plays the letter's audio once its source is known", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		const lesson = course.sections[0]?.lessons[0];
		const { user } = renderApp(`/lessons/${lesson?.id}`);
		const listen = await screen.findByRole("button", {
			name: fr.common.listen,
		});
		await waitFor(() => expect(listen).toBeEnabled());

		await user.click(listen);

		expect(
			await screen.findByRole("button", { name: fr.common.pause }),
		).toBeInTheDocument();
	});

	it("leads to the next lesson, then to the quiz", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		const section = course.sections[0];
		const { user } = renderApp(`/lessons/${section?.lessons[0]?.id}`);

		await user.click(
			await screen.findByRole("link", { name: fr.lesson.nextLesson }),
		);
		expect(
			await screen.findByRole("heading", { level: 1, name: "Bā’" }),
		).toBeInTheDocument();
		expect(
			screen.getByRole("link", { name: fr.lesson.toQuiz }),
		).toHaveAttribute("href", `/sections/${section?.id}/quiz`);
	});

	it("shows phrases one at a time, with translation and transliteration", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = darijaCourse();
		publish(fake, course);
		const { user } = renderApp(
			`/lessons/${course.sections[0]?.lessons[0]?.id}`,
		);

		expect(await screen.findByText("وَاشْ رَاكْ؟")).toHaveAttribute("lang", "ar");
		expect(screen.getByText("wach rak ?")).toBeInTheDocument();
		expect(screen.getByText("Comment vas-tu ?")).toBeInTheDocument();
		expect(screen.getByText("1 / 2")).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: fr.lesson.next }));

		expect(screen.getByText("Merci")).toBeInTheDocument();
		expect(screen.getByText("2 / 2")).toBeInTheDocument();
	});

	it("shows a text, then a verse in the Warsh reading", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = fatihaCourse();
		publish(fake, course);
		const { user } = renderApp(
			`/lessons/${course.sections[0]?.lessons[0]?.id}`,
		);

		expect(
			await screen.findByText("La Fâtiha ouvre le Coran."),
		).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: fr.lesson.next }));

		expect(screen.getByText(fr.lesson.warsh)).toBeInTheDocument();
		expect(screen.getByText("Sourate 1, verset 1")).toBeInTheDocument();
		expect(screen.getByText("ٱلْحَمْدُ لِلَّهِ رَبِّ ٱلْعَٰلَمِينَ")).toHaveClass(
			"arabic--quran",
		);
		expect(
			screen.getByText("Louange à Allah, Seigneur des mondes"),
		).toBeInTheDocument();
	});

	it("stays closed in a locked section", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		renderApp(`/lessons/${course.sections[1]?.lessons[0]?.id}`);

		expect(await screen.findByText(fr.course.locked)).toBeInTheDocument();
		expect(screen.queryByText("Tā’")).not.toBeInTheDocument();
	});
});
