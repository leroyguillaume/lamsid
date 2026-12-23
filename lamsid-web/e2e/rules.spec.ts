import { expect, request, test } from "@playwright/test";
import { Api, attempt, json, newCredentials, today } from "./support/api";
import { toneWav } from "./support/audio";
import { seedDarijaCourse } from "./support/course";
import { env } from "./support/env";
import { verificationCode } from "./support/mailbox";

// The domain rules the journeys do not walk through, checked on the running stack.

const AUDIO_MAX_BYTES = 10 * 1024 * 1024;

let admin: Api;

test.beforeAll(async () => {
	admin = await Api.superAdmin();
});

test.afterAll(async () => {
	await admin.dispose();
});

test.describe("accounts", () => {
	test("a session is an httpOnly cookie that slides 30 days ahead with each request", async () => {
		const context = await request.newContext({
			baseURL: new URL("/api/", env.baseUrl).href,
		});
		const signUp = await context.post("v1/users", {
			data: newCredentials("cookie"),
		});
		expect(signUp.status()).toBe(201);
		const cookie = signUp.headers()["set-cookie"] ?? "";
		expect(cookie).toMatch(/^lamsid_session=/);
		expect(cookie).toMatch(/HttpOnly/i);
		expect(cookie).toMatch(/Max-Age=2592000/i);
		// Safari would drop a Secure cookie on this plain HTTP stack.
		expect(cookie).not.toMatch(/; Secure/i);

		const me = await context.get("v1/users/me");
		expect(me.status()).toBe(200);
		expect(me.headers()["set-cookie"] ?? "").toMatch(/Max-Age=2592000/i);
		await context.dispose();
	});

	test("an account reads nothing but itself until it enters the code emailed to it", async () => {
		const account = newCredentials("unverified");
		const context = await request.newContext({
			baseURL: new URL("/api/", env.baseUrl).href,
		});
		expect((await context.post("v1/users", { data: account })).status()).toBe(
			201,
		);
		const refused = await context.get("v1/courses");
		expect(refused.status()).toBe(403);
		expect((await refused.json()).code).toBe("email_not_verified");
		expect((await context.get("v1/users/me")).status()).toBe(200);

		const code = await verificationCode(account.email);
		const verified = await context.put("v1/users/me/email-verification", {
			data: { code },
		});
		expect(verified.status()).toBe(200);
		expect((await context.get("v1/courses")).status()).toBe(200);
		await context.dispose();
	});

	test("an email signs in whatever its case, and signing out ends the session", async () => {
		const account = newCredentials("Mixed");
		const user = await Api.signUp(account);
		expect(user.user.email).toBe(account.email.toLowerCase());
		await user.dispose();
		const again = await Api.signIn({
			email: account.email.toUpperCase(),
			password: account.password,
		});
		expect((await again.context.delete("v1/sessions/current")).ok()).toBe(true);
		expect((await again.context.get("v1/users/me")).status()).toBe(401);
		await again.dispose();
	});

	test("a user writes no course", async () => {
		const user = await Api.signUp(newCredentials("reader"));
		const refused = await user.context.post("v1/courses", {
			data: { title: "Non", description: "", kind: "islam" },
		});
		expect(refused.status()).toBe(403);
		await user.dispose();
	});

	test("only the super admin changes a role, and never its own", async () => {
		const promoted = newCredentials("admin");
		const user = await Api.signUp(promoted);
		const target = await Api.signUp(newCredentials("target"));
		await json(
			admin.context.put(`v1/users/${user.user.id}/role`, {
				data: { role: "admin" },
			}),
		);
		const asAdmin = await Api.signIn(promoted);
		const refused = await asAdmin.context.put(
			`v1/users/${target.user.id}/role`,
			{ data: { role: "admin" } },
		);
		expect(refused.status()).toBe(403);
		const locked = await admin.context.put(`v1/users/${admin.user.id}/role`, {
			data: { role: "admin" },
		});
		expect(locked.status()).toBeGreaterThanOrEqual(400);
		expect((await locked.json()).code).toBe("super_admin_locked");
		await Promise.all([user.dispose(), target.dispose(), asAdmin.dispose()]);
	});

	test("any admin edits a course another admin wrote", async () => {
		const promoted = newCredentials("editor");
		const user = await Api.signUp(promoted);
		await json(
			admin.context.put(`v1/users/${user.user.id}/role`, {
				data: { role: "admin" },
			}),
		);
		const editor = await Api.signIn(promoted);
		const course = await admin.createCourse({
			title: "Écrit par le super admin",
			description: "",
			kind: "islam",
		});
		const section = await editor.createSection(
			course.id,
			"Ajoutée par un admin",
		);
		expect(section.id).toBeTruthy();
		await Promise.all([user.dispose(), editor.dispose()]);
	});
});

test.describe("content", () => {
	test("users see published courses only", async () => {
		const draft = await admin.createCourse({
			title: "Brouillon caché",
			description: "",
			kind: "islam",
		});
		const user = await Api.signUp(newCredentials("visitor"));
		const listed = await json<{ items: { id: string }[]; total: number }>(
			user.context.get("v1/courses", { params: { perPage: 100 } }),
		);
		expect(listed.items.map((c) => c.id)).not.toContain(draft.id);
		expect((await user.context.get(`v1/courses/${draft.id}`)).status()).toBe(
			404,
		);
		expect(
			(await user.context.get(`v1/courses/${draft.id}/package`)).status(),
		).toBe(404);
		await user.dispose();
	});

	test("each element kind goes only where its course's kind allows it", async () => {
		const arabic = await admin.createCourse({
			title: "Arabe littéraire",
			description: "",
			kind: "arabic",
			variant: "literary",
		});
		const islam = await admin.createCourse({
			title: "Islam",
			description: "",
			kind: "islam",
		});
		const arabicLesson = await admin.createLesson(
			(await admin.createSection(arabic.id, "S")).id,
			"L",
		);
		const islamLesson = await admin.createLesson(
			(await admin.createSection(islam.id, "S")).id,
			"L",
		);
		const letter = {
			kind: "letter",
			character: "ج",
			name: "Jim",
			isolated: "ج",
			initial: "جـ",
			medial: "ـجـ",
			final: "ـج",
		};
		const verse = {
			kind: "verse",
			surah: 112,
			verse: 1,
			arabic: "قُلْ هُوَ اَ۬للَّهُ أَحَدٌ",
			translation: "Dis : Il est Allah, Unique.",
		};
		const phrase = {
			kind: "phrase",
			arabic: "السلام عليكم",
			translation: "Que la paix soit sur vous",
			transliteration: null,
		};
		const text = { kind: "text", body: "Un paragraphe en français." };
		const post = (lessonId: string, data: object) =>
			admin.context.post(`v1/lessons/${lessonId}/elements`, { data });

		const refusedLetter = await post(islamLesson.id, letter);
		expect(refusedLetter.status()).toBeGreaterThanOrEqual(400);
		expect((await refusedLetter.json()).code).toBe("kind_not_allowed");
		const refusedVerse = await post(arabicLesson.id, verse);
		expect(refusedVerse.status()).toBeGreaterThanOrEqual(400);
		expect((await refusedVerse.json()).code).toBe("kind_not_allowed");
		for (const [lessonId, data] of [
			[arabicLesson.id, letter],
			[arabicLesson.id, phrase],
			[arabicLesson.id, text],
			[islamLesson.id, verse],
			[islamLesson.id, phrase],
			[islamLesson.id, text],
		] as const) {
			expect((await post(lessonId, data)).status()).toBe(201);
		}
	});

	test("an audio is stored and served as it was sent, and only audio is taken", async () => {
		const course = await seedDarijaCourse(admin, 1);
		const lessonId = course.sections[0]?.lessonId ?? "";
		const element = await admin.createElement(lessonId, {
			kind: "phrase",
			arabic: "شكرا",
			translation: "Merci",
			transliteration: null,
		});
		const bytes = toneWav(523, 0.2);
		const audio = await json<{ id: string }>(
			admin.context.put(`v1/elements/${element.id}/audio`, {
				multipart: {
					file: { name: "merci.ogg", mimeType: "audio/ogg", buffer: bytes },
				},
			}),
		);
		const served = await admin.context.get(`v1/audios/${audio.id}`);
		expect(served.headers()["content-type"]).toBe("audio/ogg");
		expect(Buffer.compare(await served.body(), bytes)).toBe(0);

		const refused = await admin.context.put(`v1/elements/${element.id}/audio`, {
			multipart: {
				file: {
					name: "notes.txt",
					mimeType: "text/plain",
					buffer: Buffer.from("pas un audio"),
				},
			},
		});
		expect(refused.status()).toBe(415);

		const upload = (size: number) =>
			admin.context.put(`v1/elements/${element.id}/audio`, {
				multipart: {
					file: {
						name: "long.wav",
						mimeType: "audio/wav",
						buffer: Buffer.alloc(size, 1),
					},
				},
			});
		const largest = await json<{ id: string }>(upload(AUDIO_MAX_BYTES));
		const largestServed = await admin.context.get(`v1/audios/${largest.id}`);
		expect(
			Buffer.compare(
				await largestServed.body(),
				Buffer.alloc(AUDIO_MAX_BYTES, 1),
			),
		).toBe(0);

		const tooLarge = await upload(AUDIO_MAX_BYTES + 1);
		expect(tooLarge.status()).toBe(413);
		expect((await tooLarge.json()).code).toBe("payload_too_large");

		// Past the envelope's margin, nginx answers, without a problem body.
		const refusedByProxy = await upload(AUDIO_MAX_BYTES + 1024 * 1024);
		expect(refusedByProxy.status()).toBe(413);
		expect(refusedByProxy.headers()["content-type"]).toBe("text/html");
	});

	test("only the audio route takes more than 1 MiB", async () => {
		const refused = await admin.context.post("v1/courses", {
			data: { title: "a".repeat(1024 * 1024) },
		});
		expect(refused.status()).toBe(413);
		expect(refused.headers()["content-type"]).toBe("text/html");
	});
});

test.describe("quiz", () => {
	test("a question takes exactly one correct choice, audio ones from the same course", async () => {
		const course = await seedDarijaCourse(admin, 1);
		const other = await seedDarijaCourse(admin, 1);
		const section = await admin.getSection(course.sections[0]?.id ?? "");
		const source = section.questions[1]?.source;
		const foreign = (await admin.getSection(other.sections[0]?.id ?? ""))
			.questions[1]?.source;
		if (!source || !foreign) {
			throw new Error("the seeded quizzes have a phrase question");
		}
		const create = (choices: object[]) =>
			admin.context.post(`v1/sections/${section.id}/questions`, {
				data: {
					kind: "text_to_translation",
					sourceElementId: source.id,
					choices,
				},
			});
		const noneCorrect = await create([
			{ correct: false, text: "A" },
			{ correct: false, text: "B" },
		]);
		expect((await noneCorrect.json()).code).toBe("validation_failed");
		const twoCorrect = await create([
			{ correct: true, text: "A" },
			{ correct: true, text: "B" },
		]);
		expect((await twoCorrect.json()).code).toBe("validation_failed");

		const lessonId = course.sections[0]?.lessonId ?? "";
		const text = await admin.createElement(lessonId, {
			kind: "text",
			body: "Un paragraphe.",
		});
		const fromText = await admin.context.post(
			`v1/sections/${section.id}/questions`,
			{
				data: {
					kind: "text_to_translation",
					sourceElementId: text.id,
					choices: [
						{ correct: true, text: "A" },
						{ correct: false, text: "B" },
					],
				},
			},
		);
		expect(fromText.status()).toBeGreaterThanOrEqual(400);
		expect(fromText.status()).toBeLessThan(500);

		const foreignAudio = await admin.context.post(
			`v1/sections/${section.id}/questions`,
			{
				data: {
					kind: "text_to_audio",
					sourceElementId: source.id,
					choices: [
						{ correct: true, elementId: source.id },
						{ correct: false, elementId: foreign.id },
					],
				},
			},
		);
		expect(foreignAudio.status()).toBeGreaterThanOrEqual(400);
		expect(foreignAudio.status()).toBeLessThan(500);
	});
});

test.describe("progress", () => {
	test("an attempt passes at 80 %, earns 50 XP the first time and 10 after, and enrolls", async () => {
		const course = await seedDarijaCourse(admin, 2);
		const [first, second] = course.sections;
		if (!first || !second) {
			throw new Error("the seeded course has two sections");
		}
		const learner = await Api.signUp(newCredentials("scorer"));
		const results = await learner.sendAttempts([
			attempt(first.id, 4, { score: 3 }),
			attempt(first.id, 5, { score: 4 }),
			attempt(first.id, 4),
			attempt(first.id, 4, { score: 0 }),
		]);
		expect(results.results.map((r) => r.outcome)).toEqual([
			"recorded",
			"recorded",
			"recorded",
			"recorded",
		]);
		expect((await learner.gamification()).xp).toBe(60);
		const enrollment = await learner.enrollment(course.id);
		expect(enrollment.sections[0]?.passedAt).not.toBeNull();
		expect(enrollment.sections[1]?.unlocked).toBe(true);
		expect(enrollment.completedAt).toBeNull();
		await learner.dispose();
	});

	test("an attempt sent twice is recorded once", async () => {
		const course = await seedDarijaCourse(admin, 1);
		const sectionId = course.sections[0]?.id ?? "";
		const learner = await Api.signUp(newCredentials("resender"));
		const once = attempt(sectionId, 4);
		await learner.sendAttempts([once]);
		await learner.sendAttempts([once]);
		expect((await learner.gamification()).xp).toBe(50);
		await learner.dispose();
	});

	test("a section passed later on unlocks the sections before it", async () => {
		const course = await seedDarijaCourse(admin, 3);
		const learner = await Api.signUp(newCredentials("skipper"));
		await learner.sendAttempts([attempt(course.sections[2]?.id ?? "", 4)]);
		const enrollment = await learner.enrollment(course.id);
		expect(enrollment.sections.map((s) => s.unlocked)).toEqual([
			true,
			true,
			true,
		]);
		await learner.dispose();
	});

	test("completion is set once and kept when the course changes", async () => {
		const course = await seedDarijaCourse(admin, 1);
		const learner = await Api.signUp(newCredentials("completer"));
		await learner.sendAttempts([attempt(course.sections[0]?.id ?? "", 4)]);
		const completedAt = (await learner.enrollment(course.id)).completedAt;
		expect(completedAt).not.toBeNull();
		await admin.createSection(course.id, "Nouvelle section");
		const after = await learner.enrollment(course.id);
		expect(after.completedAt).toBe(completedAt);
		expect(after.sections).toHaveLength(2);
		await learner.dispose();
	});

	test("the offline package's version changes with the content", async () => {
		const course = await seedDarijaCourse(admin, 1);
		const before = (await admin.getCourse(course.id)).packageVersion;
		await admin.renameLesson(course.sections[0]?.lessonId ?? "", "Renommée");
		const after = (await admin.getCourse(course.id)).packageVersion;
		expect(after).not.toBe(before);
	});
});

test.describe("gamification", () => {
	test("the streak counts consecutive local days, and earns its badge at 7", async () => {
		const course = await seedDarijaCourse(admin, 1);
		const sectionId = course.sections[0]?.id ?? "";
		const learner = await Api.signUp(newCredentials("streaker"));
		await learner.sendAttempts(
			[-6, -5, -4, -3, -2, -1, 0].map((offset) =>
				attempt(sectionId, 4, { score: 1, localDate: today(offset) }),
			),
		);
		const gamification = await learner.gamification();
		expect(gamification.streak).toEqual({ days: 7, lastDate: today() });
		const awarded = gamification.badges
			.filter((b) => b.awardedAt)
			.map((b) => b.badge);
		expect(awarded).toEqual(["seven_day_streak"]);
		expect(gamification.xp).toBe(0);
		await learner.dispose();
	});

	test("ten sections passed earn their badge, along with the first course completed", async () => {
		const course = await seedDarijaCourse(admin, 10);
		const learner = await Api.signUp(newCredentials("tenner"));
		await learner.sendAttempts(
			course.sections.map((section) => attempt(section.id, 4)),
		);
		const gamification = await learner.gamification();
		const awarded = gamification.badges
			.filter((b) => b.awardedAt)
			.map((b) => b.badge)
			.sort();
		expect(awarded).toEqual([
			"first_course_completed",
			"first_section_passed",
			"ten_sections_passed",
		]);
		expect(gamification.xp).toBe(500);
		await learner.dispose();
	});
});
