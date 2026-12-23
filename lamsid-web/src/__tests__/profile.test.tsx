import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { fr } from "@/i18n/fr";
import { localDate } from "@/learning/dates";
import { enqueueAttempt, pendingAttempts } from "@/offline/attempts";
import { downloadCourse, getPackage } from "@/offline/packages";
import { alphabetCourse, darijaCourse } from "@/test/fixtures";
import { publish, renderApp, signedIn } from "@/test/render";
import { fakeApi, server } from "@/test/server";

describe("profile", () => {
	it("shows the XP, the streak, the completed courses and the badges", async () => {
		const fake = fakeApi();
		const account = signedIn(fake);
		const course = darijaCourse();
		publish(fake, course);
		const today = localDate(new Date());
		fake.enrollments.set(course.course.id, {
			enrolledAt: `${today}T08:00:00Z`,
			completedAt: `${today}T09:00:00Z`,
		});
		fake.attempts.set("a", {
			id: "a",
			sectionId: course.sections[0]?.id ?? "",
			score: 2,
			questionCount: 2,
			completedAt: `${today}T09:00:00Z`,
			localDate: today,
			xp: 50,
			recordedAt: "",
		});
		fake.awarded.set("first_section_passed", `${today}T09:00:00Z`);
		fake.awarded.set("first_course_completed", `${today}T09:00:00Z`);
		renderApp("/profile");

		expect(
			await screen.findByRole("heading", { level: 1, name: account.email }),
		).toBeInTheDocument();
		expect(
			screen.getByText(fr.profile.streakCaption).parentElement,
		).toHaveTextContent("1");
		expect(screen.getByText(fr.profile.xp).parentElement).toHaveTextContent(
			"50",
		);
		expect(
			screen.getByText(fr.profile.coursesCompleted_one).parentElement,
		).toHaveTextContent("1");
		const badges = within(
			screen
				.getByRole("heading", { name: "Badges · 2 / 5" })
				.closest("section") as HTMLElement,
		);
		expect(
			badges.getByText(fr.badges.first_course_completed),
		).toBeInTheDocument();
		expect(
			badges.getByText(fr.badges.seven_day_streak).parentElement,
		).toHaveTextContent(fr.profile.badgeLocked.trim());
	});

	it("asks before signing out with results still to send", async () => {
		const fake = fakeApi();
		signedIn(fake);
		server.use(
			http.post(
				"*/api/v1/users/me/quiz-attempts",
				() => new HttpResponse(null, { status: 503 }),
			),
		);
		await enqueueAttempt({
			courseId: "c",
			attempt: {
				id: crypto.randomUUID(),
				sectionId: crypto.randomUUID(),
				score: 1,
				questionCount: 1,
				completedAt: "2026-12-10T10:00:00Z",
				localDate: "2026-12-10",
			},
		});
		const { user } = renderApp("/profile");
		await screen.findByText("1 résultat à envoyer");

		await user.click(
			await screen.findByRole("button", { name: fr.profile.signOut }),
		);
		const dialog = within(screen.getByRole("alertdialog"));
		expect(
			dialog.getByText(
				"1 résultat n'est pas encore envoyé et sera perdu. Se déconnecter ?",
			),
		).toBeInTheDocument();
		await user.click(dialog.getByRole("button", { name: fr.profile.signOut }));

		expect(
			await screen.findByRole("heading", { name: fr.auth.signInTitle }),
		).toBeInTheDocument();
		expect(await pendingAttempts()).toEqual([]);
	});
});

describe("downloads", () => {
	it("lists the downloaded and the enrolled courses, and removes a download", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const alphabet = alphabetCourse();
		const darija = darijaCourse();
		publish(fake, alphabet, darija);
		const { user, unmount } = renderApp(`/courses/${alphabet.course.id}`);
		await user.click(
			await screen.findByRole("button", { name: fr.offline.download }),
		);
		await screen.findByText(/Disponible hors ligne · \d/);
		unmount();
		fake.enrollments.set(alphabet.course.id, {
			enrolledAt: "2026-12-01T10:00:00Z",
			completedAt: null,
		});
		fake.enrollments.set(darija.course.id, {
			enrolledAt: "2026-12-01T10:00:00Z",
			completedAt: null,
		});

		renderApp("/profile");
		await user.click(
			await screen.findByRole("link", { name: /Téléchargements/ }),
		);

		await waitFor(() =>
			expect(
				screen
					.getAllByRole("listitem")
					.map((row) => within(row).getByRole("heading").textContent),
			).toEqual(["Alphabet arabe", "Darija au quotidien"]),
		);
		const rows = screen.getAllByRole("listitem");
		expect(
			within(rows[1] as HTMLElement).getByRole("button", {
				name: fr.offline.downloadShort,
			}),
		).toBeInTheDocument();
		await user.click(
			within(rows[0] as HTMLElement).getByRole("button", {
				name: fr.offline.remove,
			}),
		);
		await waitFor(() =>
			expect(
				screen.getAllByRole("button", { name: fr.offline.downloadShort }),
			).toHaveLength(2),
		);
	});

	it("removes from the device a downloaded course that was deleted", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const deleted = alphabetCourse();
		const kept = darijaCourse();
		publish(fake, deleted, kept);
		await downloadCourse(deleted.course.id);
		await downloadCourse(kept.course.id);
		fake.courses = fake.courses.filter((c) => c !== deleted);

		renderApp("/downloads");

		await waitFor(() =>
			expect(
				screen
					.getAllByRole("listitem")
					.map((row) => within(row).getByRole("heading").textContent),
			).toEqual(["Darija au quotidien"]),
		);
		expect(await getPackage(deleted.course.id)).toBeUndefined();
	});
});
