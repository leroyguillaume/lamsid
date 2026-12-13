import { ApiError, api, apiUrl, call, OfflineError } from "@/api/client";
import type {
	CourseDetail,
	CoursePackage,
	Lesson,
	PackageSection,
	Section,
} from "@/api/types";
import { logger } from "@/lib/logger";
import { cacheKeys, forgetCache } from "@/offline/cache";
import { db, type StoredPackage } from "@/offline/db";

export type DownloadProgress = (done: number, total: number) => void;

async function fetchAudio(
	audioId: string,
	signal?: AbortSignal,
): Promise<ArrayBuffer> {
	let response: Response;
	try {
		response = await fetch(
			new URL(apiUrl(`/v1/audios/${audioId}`), location.origin),
			{
				credentials: "same-origin",
				...(signal ? { signal } : {}),
			},
		);
	} catch (error) {
		if (error instanceof TypeError) {
			throw new OfflineError();
		}
		throw error;
	}
	if (!response.ok) {
		throw new ApiError(response.status, undefined);
	}
	return response.arrayBuffer();
}

/**
 * Downloads a course's package and every audio it lists, then stores them
 * together: the package is stored last, so a course is either whole on the
 * device or absent. Audios already stored are not fetched again, and those
 * the new version no longer lists are deleted.
 */
export async function downloadCourse(
	courseId: string,
	onProgress: DownloadProgress = () => {},
	signal?: AbortSignal,
): Promise<StoredPackage> {
	const pkg = await call(
		api.GET("/v1/courses/{courseId}/package", {
			params: { path: { courseId } },
			...(signal ? { signal } : {}),
		}),
	);
	const database = await db();
	const stored = new Set(
		await database.getAllKeysFromIndex("audios", "courseId", courseId),
	);
	const total = pkg.audios.length;
	onProgress(0, total);
	let done = 0;
	for (const audio of pkg.audios) {
		if (!stored.has(audio.id)) {
			const bytes = await fetchAudio(audio.id, signal);
			await database.put("audios", {
				id: audio.id,
				courseId,
				contentType: audio.contentType,
				bytes,
			});
		}
		done += 1;
		onProgress(done, total);
	}
	const listed = new Set(pkg.audios.map((audio) => audio.id));
	for (const id of stored) {
		if (!listed.has(id)) {
			await database.delete("audios", id);
		}
	}
	const record: StoredPackage = {
		courseId,
		package: pkg,
		byteSize:
			new Blob([JSON.stringify(pkg)]).size +
			pkg.audios.reduce((sum, audio) => sum + audio.byteSize, 0),
		downloadedAt: new Date().toISOString(),
	};
	await database.put("packages", record);
	logger.info("offline.course_downloaded", {
		courseId,
		version: pkg.version,
		audios: total,
	});
	return record;
}

export async function removeCourse(courseId: string): Promise<void> {
	const database = await db();
	const tx = database.transaction(["packages", "audios"], "readwrite");
	const audios = tx.objectStore("audios");
	const keys = await audios.index("courseId").getAllKeys(courseId);
	await Promise.all([
		tx.objectStore("packages").delete(courseId),
		...keys.map((key) => audios.delete(key)),
		tx.done,
	]);
	logger.info("offline.course_removed", { courseId });
}

/**
 * Removes the downloaded courses missing from `visible`, the courses the API
 * lists for the user now: deleted, so gone from the device too, with the last
 * answer kept about them. Returns the ids removed.
 */
export async function removeCoursesNotIn(
	visible: ReadonlySet<string>,
): Promise<string[]> {
	const gone = (await listPackages())
		.map((stored) => stored.courseId)
		.filter((courseId) => !visible.has(courseId));
	for (const courseId of gone) {
		await removeCourse(courseId);
		await forgetCache(cacheKeys.course(courseId));
	}
	return gone;
}

export async function listPackages(): Promise<StoredPackage[]> {
	return (await db()).getAll("packages");
}

export async function getPackage(
	courseId: string,
): Promise<StoredPackage | undefined> {
	return (await db()).get("packages", courseId);
}

export async function getAudioBlob(audioId: string): Promise<Blob | undefined> {
	const stored = await (await db()).get("audios", audioId);
	return stored
		? new Blob([stored.bytes], { type: stored.contentType })
		: undefined;
}

/** Whether the course changed since its package was downloaded. */
export function isOutdated(
	stored: StoredPackage,
	packageVersion: number,
): boolean {
	return stored.package.version !== packageVersion;
}

export function packageToCourse(pkg: CoursePackage): CourseDetail {
	return {
		...pkg.course,
		sections: pkg.sections.map((section) => ({
			id: section.id,
			title: section.title,
			lessons: section.lessons.map(({ id, title }) => ({ id, title })),
			questionCount: section.questions.length,
		})),
	};
}

export function packageToSection(
	pkg: CoursePackage,
	section: PackageSection,
): Section {
	return {
		id: section.id,
		courseId: pkg.course.id,
		title: section.title,
		lessons: section.lessons.map(({ id, title }) => ({ id, title })),
		questions: section.questions,
	};
}

export async function findLesson(
	lessonId: string,
): Promise<Lesson | undefined> {
	for (const { package: pkg } of await listPackages()) {
		for (const section of pkg.sections) {
			const lesson = section.lessons.find((l) => l.id === lessonId);
			if (lesson) {
				return lesson;
			}
		}
	}
	return undefined;
}

export async function findSection(
	sectionId: string,
): Promise<Section | undefined> {
	for (const { package: pkg } of await listPackages()) {
		const section = pkg.sections.find((s) => s.id === sectionId);
		if (section) {
			return packageToSection(pkg, section);
		}
	}
	return undefined;
}
