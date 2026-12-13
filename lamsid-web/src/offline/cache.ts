import { db } from "@/offline/db";

/**
 * The last answer of the API to a read, kept for when the device is offline.
 * Written and read by the same code, so the value keeps the type it was
 * stored with.
 */
export async function readCache<T>(key: string): Promise<T | undefined> {
	const entry = await (await db()).get("cache", key);
	return entry?.value as T | undefined;
}

export async function writeCache<T>(key: string, value: T): Promise<void> {
	await (await db()).put("cache", {
		key,
		value,
		storedAt: new Date().toISOString(),
	});
}

export async function forgetCache(key: string): Promise<void> {
	await (await db()).delete("cache", key);
}

export const cacheKeys = {
	courses: "courses",
	enrollments: "enrollments",
	gamification: "gamification",
	course: (courseId: string) => `course:${courseId}`,
} as const;
