import { type DBSchema, type IDBPDatabase, openDB } from "idb";
import type { CoursePackage } from "@/api/types";
import type { PendingAttempt } from "@/learning/progress";

export interface StoredPackage {
	courseId: string;
	package: CoursePackage;
	/** The package's own size plus its audios', in bytes. */
	byteSize: number;
	downloadedAt: string;
}

/** The bytes rather than a `Blob`, which some browsers fail to keep in IndexedDB. */
export interface StoredAudio {
	id: string;
	courseId: string;
	contentType: string;
	bytes: ArrayBuffer;
}

export interface CacheEntry {
	key: string;
	value: unknown;
	storedAt: string;
}

interface LamsidDb extends DBSchema {
	packages: { key: string; value: StoredPackage };
	audios: { key: string; value: StoredAudio; indexes: { courseId: string } };
	attempts: { key: string; value: PendingAttempt };
	cache: { key: string; value: CacheEntry };
}

const DB_NAME = "lamsid";
const DB_VERSION = 1;
const STORES = ["packages", "audios", "attempts", "cache"] as const;

let connection: Promise<IDBPDatabase<LamsidDb>> | undefined;

export function db(): Promise<IDBPDatabase<LamsidDb>> {
	connection ??= openDB<LamsidDb>(DB_NAME, DB_VERSION, {
		upgrade(database) {
			database.createObjectStore("packages", { keyPath: "courseId" });
			database
				.createObjectStore("audios", { keyPath: "id" })
				.createIndex("courseId", "courseId");
			database.createObjectStore("attempts", { keyPath: "attempt.id" });
			database.createObjectStore("cache", { keyPath: "key" });
		},
	});
	return connection;
}

/** Forgets everything the device stored for the signed-in user. */
export async function clearLocalData(): Promise<void> {
	const database = await db();
	const tx = database.transaction(STORES, "readwrite");
	await Promise.all([
		...STORES.map((store) => tx.objectStore(store).clear()),
		tx.done,
	]);
}
