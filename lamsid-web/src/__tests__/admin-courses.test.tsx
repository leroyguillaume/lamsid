import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CoursePackage } from "@/api/types";
import { fr } from "@/i18n/fr";
import { alphabetCourse, darijaCourse, fatihaCourse } from "@/test/fixtures";
import { publish, renderApp, signedIn } from "@/test/render";
import { fakeApi } from "@/test/server";

/** The editor's pane, beside the outline that repeats its links. */
function pane() {
	return within(screen.getByRole("main"));
}

function titled(pkg: CoursePackage, title: string): CoursePackage {
	pkg.course.title = title;
	return pkg;
}

function asDraft(pkg: CoursePackage): CoursePackage {
	pkg.course.status = "draft";
	return pkg;
}

describe("admin space", () => {
	it("keeps learners out", async () => {
		signedIn(fakeApi(), "user");
		renderApp("/admin");

		expect(
			await screen.findByRole("heading", {
				level: 1,
				name: fr.catalogue.title,
			}),
		).toBeInTheDocument();
		expect(
			screen.queryByRole("link", { name: fr.nav.admin }),
		).not.toBeInTheDocument();
	});

	it("lists every course, drafts included, under its category", async () => {
		const fake = fakeApi();
		signedIn(fake, "admin");
		publish(fake, fatihaCourse(), asDraft(darijaCourse()), alphabetCourse());

		renderApp("/admin");

		const literary = await screen.findByRole("region", {
			name: fr.course.kind.literary,
		});
		const darija = screen.getByRole("region", { name: fr.course.kind.darija });
		const islam = screen.getByRole("region", { name: fr.course.kind.islam });
		expect(within(literary).getAllByRole("listitem")).toHaveLength(1);
		expect(within(literary).getByText("Alphabet arabe")).toBeInTheDocument();
		expect(within(darija).getAllByRole("listitem")).toHaveLength(1);
		expect(within(darija).getByText(fr.admin.status.draft)).toBeInTheDocument();
		expect(within(islam).getAllByRole("listitem")).toHaveLength(1);
		expect(within(islam).getByText("Al-Fâtiha")).toBeInTheDocument();
	});

	it("filters the courses by status, leaving out the empty categories", async () => {
		const fake = fakeApi();
		signedIn(fake, "admin");
		publish(fake, alphabetCourse(), asDraft(darijaCourse()));
		const { user } = renderApp("/admin");

		await user.click(await screen.findByLabelText(fr.admin.courses.drafts));

		expect(await screen.findByText("Darija au quotidien")).toBeInTheDocument();
		expect(screen.queryByText("Alphabet arabe")).not.toBeInTheDocument();
		expect(
			screen.queryByRole("region", { name: fr.course.kind.literary }),
		).not.toBeInTheDocument();
	});

	it("moves a course past the one of its category, over those of the others", async () => {
		const fake = fakeApi();
		signedIn(fake, "admin");
		publish(
			fake,
			titled(alphabetCourse(), "Les lettres"),
			darijaCourse(),
			fatihaCourse(),
			titled(alphabetCourse(), "Les chiffres"),
		);
		const { user } = renderApp("/admin");

		await user.click(
			await screen.findByRole("button", { name: "Monter : Les chiffres" }),
		);

		await waitFor(() =>
			expect(fake.courses.map((c) => c.course.title)).toEqual([
				"Les chiffres",
				"Les lettres",
				"Darija au quotidien",
				"Al-Fâtiha",
			]),
		);
		const literary = screen.getByRole("region", {
			name: fr.course.kind.literary,
		});
		await waitFor(() =>
			expect(
				within(literary)
					.getAllByRole("listitem")
					.map((item) => item.textContent),
			).toEqual([
				expect.stringContaining("Les chiffres"),
				expect.stringContaining("Les lettres"),
			]),
		);
	});

	it("moves a course past the next one shown when the list is filtered", async () => {
		const fake = fakeApi();
		signedIn(fake, "admin");
		publish(
			fake,
			titled(alphabetCourse(), "Les lettres"),
			asDraft(titled(alphabetCourse(), "Les voyelles")),
			titled(alphabetCourse(), "Les chiffres"),
		);
		const { user } = renderApp("/admin?status=published");

		await user.click(
			await screen.findByRole("button", { name: "Descendre : Les lettres" }),
		);

		await waitFor(() =>
			expect(fake.courses.map((c) => c.course.title)).toEqual([
				"Les voyelles",
				"Les chiffres",
				"Les lettres",
			]),
		);
	});
});

describe("creating a course", () => {
	it("checks the form, then opens the new draft in the editor", async () => {
		const fake = fakeApi();
		signedIn(fake, "admin");
		const { user } = renderApp("/admin");

		await user.click(
			await screen.findByRole("link", { name: fr.admin.courses.new }),
		);
		await user.click(
			screen.getByRole("button", { name: fr.admin.course.create }),
		);
		expect(
			screen.getByLabelText(fr.admin.course.title),
		).toHaveAccessibleDescription(fr.admin.validation.required);

		await user.type(screen.getByLabelText(fr.admin.course.title), "Le Coran");
		await user.click(screen.getByLabelText(fr.admin.course.kinds.islam));
		expect(screen.queryByText(fr.admin.course.variant)).not.toBeInTheDocument();
		await user.click(
			screen.getByRole("button", { name: fr.admin.course.create }),
		);

		expect(
			await screen.findByRole("heading", { level: 1, name: "Le Coran" }),
		).toBeInTheDocument();
		expect(fake.courses[0]?.course).toMatchObject({
			title: "Le Coran",
			kind: "islam",
			variant: null,
			status: "draft",
		});
		expect(
			screen.getByRole("button", { name: fr.admin.status.draft }),
		).toHaveAttribute("aria-pressed", "true");
	});
});

describe("editing a course", () => {
	it("publishes a draft, and takes it back", async () => {
		const fake = fakeApi();
		signedIn(fake, "admin");
		const course = asDraft(darijaCourse());
		publish(fake, course);
		const { user } = renderApp(`/admin/courses/${course.course.id}`);

		await user.click(
			await screen.findByRole("button", { name: fr.admin.status.published }),
		);
		expect(
			await screen.findByRole("button", {
				name: fr.admin.status.published,
				pressed: true,
			}),
		).toBeInTheDocument();
		expect(course.course.status).toBe("published");

		await user.click(
			screen.getByRole("button", { name: fr.admin.status.draft }),
		);
		await screen.findByRole("button", {
			name: fr.admin.status.draft,
			pressed: true,
		});
		expect(course.course.status).toBe("draft");
	});

	it("changes the title, and says why a kind the content forbids is refused", async () => {
		const fake = fakeApi();
		signedIn(fake, "admin");
		const course = alphabetCourse();
		publish(fake, course);
		const { user } = renderApp(`/admin/courses/${course.course.id}`);

		const title = await screen.findByLabelText(fr.admin.course.title);
		await user.clear(title);
		await user.type(title, "L'alphabet");
		await user.click(screen.getByLabelText(fr.admin.course.variants.darija));
		await user.click(screen.getByRole("button", { name: fr.admin.save }));
		expect(await screen.findByRole("status")).toHaveTextContent(fr.admin.saved);
		expect(course.course).toMatchObject({
			title: "L'alphabet",
			variant: "darija",
			status: "published",
		});
		expect(
			await screen.findByRole("heading", { level: 1, name: "L'alphabet" }),
		).toBeInTheDocument();

		await user.click(screen.getByLabelText(fr.admin.course.kinds.islam));
		await user.click(screen.getByRole("button", { name: fr.admin.save }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			fr.admin.course.kindLocked,
		);
		expect(course.course.kind).toBe("arabic");
	});

	it("adds, reorders and deletes sections", async () => {
		const fake = fakeApi();
		signedIn(fake, "admin");
		const course = alphabetCourse();
		publish(fake, course);
		const [first, second] = course.sections;
		const { user } = renderApp(`/admin/courses/${course.course.id}`);

		await user.click(
			await screen.findByRole("button", {
				name: `Descendre : Section 1 · ${first?.title}`,
			}),
		);
		expect(
			await pane().findByRole("link", { name: `Section 1 · ${second?.title}` }),
		).toBeInTheDocument();
		expect(course.sections.map((s) => s.id).slice(0, 2)).toEqual([
			second?.id,
			first?.id,
		]);

		await user.type(screen.getByLabelText(fr.admin.sections.add), "Dāl");
		await user.click(screen.getByRole("button", { name: fr.admin.add }));
		expect(
			await pane().findByRole("link", { name: "Section 4 · Dāl" }),
		).toBeInTheDocument();
		expect(screen.getByLabelText(fr.admin.sections.add)).toHaveValue("");

		await user.click(
			screen.getByRole("button", { name: "Supprimer : Section 4 · Dāl" }),
		);
		await user.click(screen.getByRole("button", { name: fr.admin.confirm }));
		await waitFor(() =>
			expect(
				screen.queryByRole("link", { name: "Section 4 · Dāl" }),
			).not.toBeInTheDocument(),
		);
		expect(course.sections).toHaveLength(3);
	});
});

describe("deleting a course", () => {
	it("says what is lost, can be cancelled, then deletes and goes back to the list", async () => {
		const fake = fakeApi();
		signedIn(fake, "admin");
		const course = alphabetCourse();
		publish(fake, course, darijaCourse());
		const { user } = renderApp(`/admin/courses/${course.course.id}`);

		await user.click(
			await screen.findByRole("button", { name: fr.admin.course.delete }),
		);
		const dialog = screen.getByRole("alertdialog");
		expect(dialog).toHaveAccessibleName(
			fr.admin.course.confirmDelete.replace("{{title}}", "Alphabet arabe"),
		);
		expect(dialog).toHaveTextContent("définitif");
		expect(dialog).toHaveTextContent("progression");
		await user.click(
			within(dialog).getByRole("button", { name: fr.admin.cancel }),
		);
		expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
		expect(fake.courses).toHaveLength(2);

		await user.click(
			screen.getByRole("button", { name: fr.admin.course.delete }),
		);
		await user.click(
			within(screen.getByRole("alertdialog")).getByRole("button", {
				name: fr.admin.confirm,
			}),
		);
		const list = await screen.findByRole("list");
		expect(within(list).getByText("Darija au quotidien")).toBeInTheDocument();
		expect(within(list).queryByText("Alphabet arabe")).not.toBeInTheDocument();
		expect(fake.courses.map((c) => c.course.title)).toEqual([
			"Darija au quotidien",
		]);
		expect(fake.requests).toContain(`DELETE /v1/courses/${course.course.id}`);
	});
});

describe("editing a section", () => {
	it("renames it, adds and reorders its lessons, and leads to its quiz", async () => {
		const fake = fakeApi();
		signedIn(fake, "admin");
		const course = alphabetCourse();
		publish(fake, course);
		const section = course.sections[0];
		const { user } = renderApp(
			`/admin/courses/${course.course.id}/sections/${section?.id}`,
		);

		const title = await screen.findByLabelText(fr.admin.course.title);
		await user.clear(title);
		await user.type(title, "Les deux premières");
		await user.click(screen.getByRole("button", { name: fr.admin.rename }));
		expect(
			await screen.findByRole("heading", {
				level: 2,
				name: "Section 1 · Les deux premières",
			}),
		).toBeInTheDocument();

		await user.type(screen.getByLabelText(fr.admin.lessons.add), "Tā’");
		await user.click(screen.getByRole("button", { name: fr.admin.add }));
		await user.click(
			await screen.findByRole("button", { name: "Monter : Leçon 3 · Tā’" }),
		);
		expect(
			await pane().findByRole("link", { name: "Leçon 2 · Tā’" }),
		).toBeInTheDocument();
		expect(section?.lessons.map((l) => l.title)).toEqual([
			"Alif",
			"Tā’",
			"Bā’",
		]);

		expect(
			pane().getByRole("link", { name: "Quiz · 5 questions" }),
		).toHaveAttribute(
			"href",
			`/admin/courses/${course.course.id}/sections/${section?.id}/quiz`,
		);
	});

	it("says why a lesson a quiz relies on cannot go", async () => {
		const fake = fakeApi();
		signedIn(fake, "admin");
		const course = fatihaCourse();
		publish(fake, course);
		const section = course.sections[0];
		const { user } = renderApp(
			`/admin/courses/${course.course.id}/sections/${section?.id}`,
		);

		await user.click(
			await screen.findByRole("button", {
				name: "Supprimer : Leçon 1 · Louange",
			}),
		);
		await user.click(screen.getByRole("button", { name: fr.admin.confirm }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			fr.admin.lessons.inUse,
		);
		expect(section?.lessons).toHaveLength(1);
	});
});
