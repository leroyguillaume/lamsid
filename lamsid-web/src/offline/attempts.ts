import { ApiError, api, call } from "@/api/client";
import {
	isDailyAttempt,
	isSectionAttempt,
	type PendingAttempt,
	type PendingDailyAttempt,
	type PendingSectionAttempt,
} from "@/learning/progress";
import { logger } from "@/lib/logger";
import { db } from "@/offline/db";

/** The most attempts the API records in one request. */
export const BATCH_SIZE = 100;

export async function enqueueAttempt(pending: PendingAttempt): Promise<void> {
	await (await db()).put("attempts", pending);
	logger.debug("attempts.queued", { ...pending.attempt });
}

export async function pendingAttempts(): Promise<PendingAttempt[]> {
	const all = await (await db()).getAll("attempts");
	return all.sort((a, b) =>
		a.attempt.completedAt.localeCompare(b.attempt.completedAt),
	);
}

async function forget(ids: readonly string[]): Promise<void> {
	const database = await db();
	const tx = database.transaction("attempts", "readwrite");
	await Promise.all([...ids.map((id) => tx.store.delete(id)), tx.done]);
}

/** Sends a batch; resolves to the ids the API is done with. */
type SendBatch<T> = (batch: T[]) => Promise<string[]>;

async function sendSectionAttempts(
	batch: PendingSectionAttempt[],
): Promise<string[]> {
	const { results } = await call(
		api.POST("/v1/users/me/quiz-attempts", {
			body: { attempts: batch.map(({ attempt }) => attempt) },
		}),
	);
	// Recorded or about a deleted section: either way, done with it.
	return results.map((result) => result.id);
}

async function sendDailyAttempts(
	batch: PendingDailyAttempt[],
): Promise<string[]> {
	const attempts = batch.map(({ attempt }) => attempt);
	await call(
		api.POST("/v1/users/me/daily-quiz-attempts", { body: { attempts } }),
	);
	return attempts.map((attempt) => attempt.id);
}

async function sendBatches<T extends PendingAttempt>(
	kind: (pending: PendingAttempt) => pending is T,
	send: SendBatch<T>,
): Promise<number> {
	let sent = 0;
	for (;;) {
		const batch = (await pendingAttempts()).filter(kind).slice(0, BATCH_SIZE);
		if (batch.length === 0) {
			return sent;
		}
		try {
			const done = await send(batch);
			await forget(done);
			if (done.length === 0) {
				return sent;
			}
			sent += done.length;
		} catch (error) {
			if (
				error instanceof ApiError &&
				(error.status === 400 || error.status === 422)
			) {
				// The API will refuse this batch whatever the network does:
				// keeping it would block every attempt queued after it.
				logger.error("attempts.rejected", {
					status: error.status,
					code: error.code,
					ids: batch.map(({ attempt }) => attempt.id),
				});
				await forget(batch.map(({ attempt }) => attempt.id));
				continue;
			}
			throw error;
		}
	}
}

async function sendAll(): Promise<number> {
	const sections = await sendBatches(isSectionAttempt, sendSectionAttempts);
	return sections + (await sendBatches(isDailyAttempt, sendDailyAttempts));
}

let inFlight: Promise<number> | undefined;

/**
 * Sends every queued attempt, in batches, oldest first. An attempt leaves the
 * queue once the API acknowledged it; a failed request leaves the rest queued
 * for the next call. Concurrent calls share one run.
 */
export function flushAttempts(): Promise<number> {
	inFlight ??= sendAll().finally(() => {
		inFlight = undefined;
	});
	return inFlight;
}
