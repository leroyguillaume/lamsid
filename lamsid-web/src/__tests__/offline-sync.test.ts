import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";
import { OfflineError } from "@/api/client";
import type { PendingSectionAttempt } from "@/learning/progress";
import {
	BATCH_SIZE,
	enqueueAttempt,
	flushAttempts,
	pendingAttempts,
} from "@/offline/attempts";
import { alphabetCourse } from "@/test/fixtures";
import { publish, signedIn } from "@/test/render";
import { fakeApi, server } from "@/test/server";

function attempt(
	sectionId: string,
	minute: number,
	score = 5,
): PendingSectionAttempt {
	return {
		courseId: "course",
		attempt: {
			id: crypto.randomUUID(),
			sectionId,
			score,
			questionCount: 5,
			completedAt: `2026-12-10T12:${String(minute % 60).padStart(2, "0")}:${String(Math.floor(minute / 60)).padStart(2, "0")}Z`,
			localDate: "2026-12-10",
		},
	};
}

describe("queued attempts", () => {
	it("are sent oldest first and leave the queue once recorded", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		const sectionId = course.sections[0]?.id ?? "";
		const late = attempt(sectionId, 2);
		const early = attempt(sectionId, 1);
		await enqueueAttempt(late);
		await enqueueAttempt(early);

		expect(await flushAttempts()).toBe(2);

		expect(await pendingAttempts()).toEqual([]);
		expect([...fake.attempts.keys()]).toEqual([
			early.attempt.id,
			late.attempt.id,
		]);
	});

	it("are sent in batches of at most 100", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		const sectionId = course.sections[0]?.id ?? "";
		const sizes: number[] = [];
		server.events.on("request:start", async ({ request }) => {
			if (request.method === "POST") {
				sizes.push(
					((await request.clone().json()) as { attempts: unknown[] }).attempts
						.length,
				);
			}
		});
		for (let i = 0; i < BATCH_SIZE + 5; i++) {
			await enqueueAttempt(attempt(sectionId, i, 1));
		}

		expect(await flushAttempts()).toBe(BATCH_SIZE + 5);

		expect(sizes).toEqual([BATCH_SIZE, 5]);
		server.events.removeAllListeners();
	});

	it("are recorded once, even when sent again after a lost response", async () => {
		const fake = fakeApi();
		signedIn(fake);
		const course = alphabetCourse();
		publish(fake, course);
		const queued = attempt(course.sections[0]?.id ?? "", 1);
		server.use(
			http.post("*/api/v1/users/me/quiz-attempts", () => HttpResponse.error(), {
				once: true,
			}),
		);
		await enqueueAttempt(queued);
		await expect(flushAttempts()).rejects.toBeInstanceOf(OfflineError);
		expect(await pendingAttempts()).toHaveLength(1);

		// The server recorded it before the response was lost.
		fake.attempts.set(queued.attempt.id, {
			...queued.attempt,
			xp: 50,
			recordedAt: "",
		});
		expect(await flushAttempts()).toBe(1);

		expect(await pendingAttempts()).toEqual([]);
		expect(fake.attempts.size).toBe(1);
	});

	it("drop an attempt whose section is gone", async () => {
		signedIn(fakeApi());
		await enqueueAttempt(attempt(crypto.randomUUID(), 1));

		await flushAttempts();

		expect(await pendingAttempts()).toEqual([]);
	});

	it("stay queued while the device is offline", async () => {
		signedIn(fakeApi());
		vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
		await enqueueAttempt(attempt(crypto.randomUUID(), 1));

		await expect(flushAttempts()).rejects.toBeInstanceOf(OfflineError);

		expect(await pendingAttempts()).toHaveLength(1);
	});

	it("stay queued when the session is gone", async () => {
		await enqueueAttempt(attempt(crypto.randomUUID(), 1));

		await expect(flushAttempts()).rejects.toMatchObject({ status: 401 });

		expect(await pendingAttempts()).toHaveLength(1);
	});

	it("are dropped when the API refuses them as invalid, so they block nothing behind", async () => {
		signedIn(fakeApi());
		await enqueueAttempt({
			...attempt(crypto.randomUUID(), 1),
			attempt: { ...attempt("x", 1).attempt, score: 9 },
		});

		await flushAttempts();

		expect(await pendingAttempts()).toEqual([]);
	});
});
