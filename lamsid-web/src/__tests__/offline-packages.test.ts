import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";
import { loadCourse, loadLesson, loadSection } from "@/data/repository";
import { cacheKeys, readCache } from "@/offline/cache";
import {
	downloadCourse,
	getAudioBlob,
	getPackage,
	isOutdated,
	listPackages,
	removeCourse,
	removeCoursesNotIn,
} from "@/offline/packages";
import { alphabetCourse, audio, darijaCourse, phrase } from "@/test/fixtures";
import { publish, signedIn } from "@/test/render";
import { fakeApi, server } from "@/test/server";

function audioRequests(): string[] {
	return fakeApi().requests.filter((r) => r.startsWith("GET /v1/audios/"));
}

describe("downloading a course", () => {
	it("stores its package and every audio it lists, reporting progress", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		const progress: [number, number][] = [];

		const stored = await downloadCourse(course.course.id, (done, total) =>
			progress.push([done, total]),
		);

		expect(stored.package.version).toBe(1);
		expect(await listPackages()).toHaveLength(1);
		expect(progress.at(-1)).toEqual([
			course.audios.length,
			course.audios.length,
		]);
		expect(audioRequests()).toHaveLength(course.audios.length);
		const first = course.audios[0];
		const blob = first ? await getAudioBlob(first.id) : undefined;
		expect(blob?.type).toBe("audio/mpeg");
		expect(blob?.size).toBe(first?.byteSize);
	});

	it("fetches only the new audios of an update, and deletes those no longer listed", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		await downloadCourse(course.course.id);
		const removed = course.audios.shift();
		const lesson = course.sections[0]?.lessons[0];
		const added = phrase(lesson?.id ?? "", "سَلَام", "Paix");
		const addedAudio = added.audio ?? audio();
		lesson?.elements.push(added);
		course.audios.push(addedAudio);
		course.version = 2;
		course.course.packageVersion = 2;
		fake.requests.length = 0;

		await downloadCourse(course.course.id);

		expect(audioRequests()).toEqual([`GET /v1/audios/${addedAudio.id}`]);
		expect(
			removed ? await getAudioBlob(removed.id) : "missing",
		).toBeUndefined();
		expect((await getPackage(course.course.id))?.package.version).toBe(2);
	});

	it("stores nothing of a download that fails", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		const broken = course.audios.at(-1)?.id ?? "";
		server.use(
			http.get(
				`*/api/v1/audios/${broken}`,
				() => new HttpResponse(null, { status: 500 }),
			),
		);

		await expect(downloadCourse(course.course.id)).rejects.toMatchObject({
			status: 500,
		});

		expect(await getPackage(course.course.id)).toBeUndefined();
	});

	it("tells an outdated package from the course's version", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		const stored = await downloadCourse(course.course.id);

		expect(isOutdated(stored, 1)).toBe(false);
		expect(isOutdated(stored, 2)).toBe(true);
	});

	it("deletes the package and its audios on removal", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		await downloadCourse(course.course.id);

		await removeCourse(course.course.id);

		expect(await listPackages()).toEqual([]);
		const first = course.audios[0];
		expect(first ? await getAudioBlob(first.id) : "missing").toBeUndefined();
	});
});

describe("removing deleted courses", () => {
	it("removes the downloads the API no longer lists, with their audios and the course kept for offline", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const deleted = alphabetCourse();
		const kept = darijaCourse();
		publish(fake, deleted, kept);
		await loadCourse(deleted.course.id);
		await downloadCourse(deleted.course.id);
		await downloadCourse(kept.course.id);

		const removed = await removeCoursesNotIn(new Set([kept.course.id]));

		expect(removed).toEqual([deleted.course.id]);
		expect((await listPackages()).map((p) => p.courseId)).toEqual([
			kept.course.id,
		]);
		const first = deleted.audios[0];
		expect(first ? await getAudioBlob(first.id) : "missing").toBeUndefined();
		expect(
			await readCache(cacheKeys.course(deleted.course.id)),
		).toBeUndefined();
		vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
		await expect(loadCourse(deleted.course.id)).rejects.toMatchObject({
			name: "OfflineError",
		});
	});
});

describe("reading offline", () => {
	it("serves a downloaded course, its lessons and its quizzes from the device", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		await downloadCourse(course.course.id);
		vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
		const section = course.sections[1];
		const lesson = section?.lessons[0];

		const view = await loadCourse(course.course.id);
		expect(view.fromPackage).toBe(true);
		expect(view.course.sections.map((s) => s.questionCount)).toEqual([5, 5, 5]);
		expect((await loadLesson(lesson?.id ?? "")).elements).toEqual(
			lesson?.elements,
		);
		expect((await loadSection(section?.id ?? "")).questions).toEqual(
			section?.questions,
		);
	});

	it("fails for a course that is not downloaded", async () => {
		signedIn(fakeApi());
		vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);

		await expect(loadCourse(crypto.randomUUID())).rejects.toMatchObject({
			name: "OfflineError",
		});
	});
});
