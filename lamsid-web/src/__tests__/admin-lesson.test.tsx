import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, describe, expect, it } from "vitest";
import { fr } from "@/i18n/fr";
import { alphabetCourse, darijaCourse, fatihaCourse } from "@/test/fixtures";
import { installMicrophone, removeMicrophone } from "@/test/media";
import { publish, renderApp, signedIn } from "@/test/render";
import { fakeApi, server } from "@/test/server";

afterEach(() => {
	removeMicrophone();
});

function pane() {
	return within(screen.getByRole("main"));
}

function openLesson(
	make: typeof darijaCourse,
	sectionIndex = 0,
	lessonIndex = 0,
) {
	const fake = fakeApi();
	signedIn(fake, "admin");
	const course = make();
	publish(fake, course);
	const lesson = course.sections[sectionIndex]?.lessons[lessonIndex];
	if (!lesson) {
		throw new Error("no such lesson");
	}
	const view = renderApp(
		`/admin/courses/${course.course.id}/lessons/${lesson.id}`,
	);
	return { ...view, fake, course, lesson };
}

describe("lesson elements", () => {
	it("offers only the kinds the course allows", async () => {
		openLesson(fatihaCourse);
		const add = await screen.findByRole("group", {
			name: fr.admin.elements.add,
		});
		expect(
			within(add)
				.getAllByRole("button")
				.map((button) => button.textContent),
		).toEqual([
			fr.admin.elements.kinds.phrase,
			fr.admin.elements.kinds.verse,
			fr.admin.elements.kinds.text,
		]);
	});

	it("checks a new phrase, then adds it at the end of the lesson", async () => {
		const { user, lesson } = openLesson(darijaCourse);
		const add = await screen.findByRole("group", {
			name: fr.admin.elements.add,
		});
		await user.click(
			within(add).getByRole("button", { name: fr.admin.elements.kinds.phrase }),
		);
		await user.click(screen.getByRole("button", { name: fr.admin.save }));
		const arabic = screen.getByLabelText(fr.admin.elements.fields.arabic);
		expect(arabic).toHaveAccessibleDescription(fr.admin.validation.required);
		expect(arabic).toHaveAttribute("dir", "rtl");

		await user.type(arabic, "بْسَلَامَة");
		await user.type(
			screen.getByLabelText(fr.admin.elements.fields.translation),
			"Au revoir",
		);
		await user.click(screen.getByRole("button", { name: fr.admin.save }));

		expect(
			await pane().findByText("بْسَلَامَة", { selector: "span" }),
		).toHaveAttribute("lang", "ar");
		expect(
			pane().getByText("Au revoir", { selector: "span" }),
		).toBeInTheDocument();
		expect(lesson.elements.at(-1)).toMatchObject({
			kind: "phrase",
			arabic: "بْسَلَامَة",
			translation: "Au revoir",
			transliteration: null,
			audio: null,
		});
		expect(
			screen.getByRole("button", { name: `${fr.admin.close} : Élément 3` }),
		).toHaveAttribute("aria-expanded", "true");
	});

	it("edits a verse", async () => {
		const { user, lesson } = openLesson(fatihaCourse);
		await user.click(
			await screen.findByRole("button", {
				name: `${fr.admin.edit} : Élément 2`,
			}),
		);
		const surah = screen.getByLabelText(fr.admin.elements.fields.surah);
		expect(surah).toHaveValue("1");
		const verse = screen.getByLabelText(fr.admin.elements.fields.verse);
		await user.clear(verse);
		await user.type(verse, "300");
		await user.click(screen.getByRole("button", { name: fr.admin.save }));
		expect(verse).toHaveAccessibleDescription("Entre 1 et 286.");

		await user.clear(verse);
		await user.type(verse, "2");
		await user.click(screen.getByRole("button", { name: fr.admin.save }));
		expect(await screen.findByText(fr.admin.saved)).toBeInTheDocument();
		expect(lesson.elements[1]).toMatchObject({ kind: "verse", verse: 2 });
	});

	it("reorders elements, and says why one a quiz uses cannot go", async () => {
		const { user, lesson, fake } = openLesson(darijaCourse);
		const [first, second] = lesson.elements;

		await user.click(
			await screen.findByRole("button", { name: "Descendre : Élément 1" }),
		);
		await waitFor(() =>
			expect(lesson.elements.map((e) => e.id)).toEqual([second?.id, first?.id]),
		);
		expect(fake.requests).toContain(
			`PUT /v1/lessons/${lesson.id}/element-order`,
		);

		await user.click(
			screen.getByRole("button", { name: "Supprimer : Élément 1" }),
		);
		await user.click(screen.getByRole("button", { name: fr.admin.confirm }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			fr.problems.element_in_use,
		);
		expect(lesson.elements).toHaveLength(2);
	});

	it("deletes an element no question uses", async () => {
		const { user, lesson } = openLesson(fatihaCourse);
		await user.click(
			await screen.findByRole("button", { name: "Supprimer : Élément 1" }),
		);
		await user.click(screen.getByRole("button", { name: fr.admin.confirm }));
		await waitFor(() => expect(lesson.elements).toHaveLength(1));
		expect(
			await screen.findByRole("button", { name: "Supprimer : Élément 1" }),
		).toBeInTheDocument();
	});
});

describe("element audio", () => {
	it("sends a picked file at once, then plays it as the element's audio", async () => {
		const { user, lesson } = openLesson(alphabetCourse);
		const before = lesson.elements[0]?.audio?.id;
		await user.click(
			await screen.findByRole("button", {
				name: `${fr.admin.edit} : Élément 1`,
			}),
		);
		expect(
			screen.getByRole("tab", { name: fr.admin.audio.file }),
		).toHaveAttribute("aria-selected", "true");

		await user.upload(
			screen.getByLabelText(fr.admin.audio.pick),
			new File(["alif"], "alif.mp3", { type: "audio/mpeg" }),
		);

		expect(await screen.findByText(fr.admin.audio.sent)).toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: fr.admin.audio.listen }),
		).not.toBeInTheDocument();
		const audio = lesson.elements[0]?.audio;
		expect(audio).toMatchObject({ contentType: "audio/mpeg", byteSize: 4 });
		expect(audio?.id).not.toBe(before);
		await user.click(
			screen.getByRole("button", { name: fr.admin.audio.current }),
		);
		expect(
			await screen.findByRole("button", { name: fr.common.pause }),
		).toBeInTheDocument();
	});

	it("refuses a file that is not audio before sending it", async () => {
		const { user, fake } = openLesson(alphabetCourse);
		await user.click(
			await screen.findByRole("button", {
				name: `${fr.admin.edit} : Élément 1`,
			}),
		);
		const input = screen.getByLabelText(fr.admin.audio.pick);
		input.removeAttribute("accept");
		await user.upload(
			input,
			new File(["png"], "alif.png", { type: "image/png" }),
		);

		expect(screen.getByRole("alert")).toHaveTextContent(
			fr.problems.unsupported_media_type,
		);
		expect(
			screen.queryByRole("button", { name: fr.admin.audio.send }),
		).not.toBeInTheDocument();
		expect(fake.requests.some((r) => r.endsWith("/audio"))).toBe(false);
	});

	it.each([
		[
			"the API",
			() => HttpResponse.json({ code: "payload_too_large" }, { status: 413 }),
		],
		[
			"a proxy, without a problem body",
			() =>
				new HttpResponse("<html>413 Request Entity Too Large</html>", {
					status: 413,
					headers: { "Content-Type": "text/html" },
				}),
		],
	])(
		"says that the file is too large when %s refuses it",
		async (_, refuse) => {
			const { user } = openLesson(alphabetCourse);
			server.use(http.put("*/api/v1/elements/:elementId/audio", refuse));
			await user.click(
				await screen.findByRole("button", {
					name: `${fr.admin.edit} : Élément 1`,
				}),
			);

			await user.upload(
				screen.getByLabelText(fr.admin.audio.pick),
				new File(["RIFF"], "alif.wav", { type: "audio/wav" }),
			);

			expect(
				await screen.findByText(fr.problems.payload_too_large),
			).toBeInTheDocument();
		},
	);

	it("records the microphone, plays the take back, then sends it", async () => {
		const microphone = installMicrophone();
		const { user, lesson } = openLesson(alphabetCourse);
		await user.click(
			await screen.findByRole("button", {
				name: `${fr.admin.edit} : Élément 1`,
			}),
		);
		await user.click(
			screen.getByRole("tab", { name: fr.admin.audio.microphone }),
		);
		await user.click(
			screen.getByRole("button", { name: fr.admin.audio.record }),
		);

		expect(await screen.findByRole("timer")).toHaveTextContent("0:00");
		await user.click(screen.getByRole("button", { name: fr.admin.audio.stop }));
		expect(microphone.track.stop).toHaveBeenCalled();
		expect(
			screen.getByText("À envoyer : enregistrement de 0:00"),
		).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: fr.admin.audio.redo }));
		expect(
			screen.queryByRole("button", { name: fr.admin.audio.send }),
		).not.toBeInTheDocument();
		await user.click(
			screen.getByRole("button", { name: fr.admin.audio.record }),
		);
		await user.click(
			await screen.findByRole("button", { name: fr.admin.audio.stop }),
		);
		await user.click(screen.getByRole("button", { name: fr.admin.audio.send }));

		expect(await screen.findByText(fr.admin.audio.sent)).toBeInTheDocument();
		expect(lesson.elements[0]?.audio).toMatchObject({
			contentType: "audio/webm;codecs=opus",
			byteSize: 4,
		});
		expect(microphone.getUserMedia).toHaveBeenCalledTimes(2);
	});

	it("says when the microphone is refused", async () => {
		installMicrophone({ allow: false });
		const { user } = openLesson(alphabetCourse);
		await user.click(
			await screen.findByRole("button", {
				name: `${fr.admin.edit} : Élément 1`,
			}),
		);
		await user.click(
			screen.getByRole("tab", { name: fr.admin.audio.microphone }),
		);
		await user.click(
			screen.getByRole("button", { name: fr.admin.audio.record }),
		);
		expect(await screen.findByRole("alert")).toHaveTextContent(
			fr.admin.audio.denied,
		);
	});

	it("says when the browser cannot record", async () => {
		const { user } = openLesson(alphabetCourse);
		await user.click(
			await screen.findByRole("button", {
				name: `${fr.admin.edit} : Élément 1`,
			}),
		);
		await user.click(
			screen.getByRole("tab", { name: fr.admin.audio.microphone }),
		);
		await user.click(
			screen.getByRole("button", { name: fr.admin.audio.record }),
		);
		expect(await screen.findByRole("alert")).toHaveTextContent(
			fr.admin.audio.unsupported,
		);
	});
});
