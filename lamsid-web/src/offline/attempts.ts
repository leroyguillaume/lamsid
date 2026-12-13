import { ApiError, api, call } from "@/api/client";
import type { PendingAttempt } from "@/learning/progress";
import { logger } from "@/lib/logger";
import { db } from "@/offline/db";

/** The most attempts the API records in one request. */
export const BATCH_SIZE = 100;

export async function enqueueAttempt(pending: PendingAttempt): Promise<void> {
	await (await db()).put("attempts", pending);
	logger.debug("attempts.queued", {
		id: pending.attempt.id,
		sectionId: pending.attempt.sectionId,
	});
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

async function sendBatches(): Promise<number> {
	let sent = 0;
	for (;;) {
		const batch = (await pendingAttempts()).slice(0, BATCH_SIZE);
		if (batch.length === 0) {
			return sent;
		}
		try {
			const { results } = await call(
				api.POST("/v1/users/me/quiz-attempts", {
					body: { attempts: batch.map(({ attempt }) => attempt) },
				}),
			);
			// Recorded or about a deleted section: either way, done with it.
			await forget(results.map((result) => result.id));
			if (results.length === 0) {
				return sent;
			}
			sent += results.length;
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

let inFlight: Promise<number> | undefined;

/**
 * Sends every queued attempt, in batches, oldest first. An attempt leaves the
 * queue once the API acknowledged it; a failed request leaves the rest queued
 * for the next call. Concurrent calls share one run.
 */
export function flushAttempts(): Promise<number> {
	inFlight ??= sendBatches().finally(() => {
		inFlight = undefined;
	});
	return inFlight;
}
