import { randomUUID } from "node:crypto";
import {
	type APIRequestContext,
	type APIResponse,
	expect,
	request,
} from "@playwright/test";
import type { components } from "@/api/schema";
import type {
	Course,
	CourseDetail,
	CreateCourse,
	ElementRequest,
	Enrollment,
	Gamification,
	LessonElement,
	QuestionRequest,
	QuizAttempt,
	QuizAttemptResult,
	Section,
	SessionResponse,
	User,
	UserPage,
} from "@/api/types";
import { toneWav } from "./audio";
import { env } from "./env";
import { verificationCode } from "./mailbox";

export type CreateQuizAttemptsRequest =
	components["schemas"]["CreateQuizAttemptsRequest"];

export interface Credentials {
	email: string;
	password: string;
}

/** A fresh account: a unique email and a password drawn for this run. */
export function newCredentials(prefix: string): Credentials {
	return {
		email: `${prefix}-${randomUUID().slice(0, 8)}@e2e.localhost`,
		password: randomUUID(),
	};
}

/** Today on this machine, the day the browser records as the attempt's `localDate`. */
export function today(offsetDays = 0): string {
	const day = new Date();
	day.setDate(day.getDate() + offsetDays);
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

/** The API of the stack under test, with the session of one account. */
export class Api {
	readonly context: APIRequestContext;
	readonly user: User;

	private constructor(context: APIRequestContext, user: User) {
		this.context = context;
		this.user = user;
	}

	static async signIn(credentials: Credentials): Promise<Api> {
		const context = await Api.context();
		const session = await json<SessionResponse>(
			context.post("v1/sessions", { data: credentials }),
		);
		return new Api(context, session.user);
	}

	/** Signs up and verifies the email with the code sent to it. */
	static async signUp(credentials: Credentials): Promise<Api> {
		const context = await Api.context();
		await json<User>(context.post("v1/users", { data: credentials }));
		const code = await verificationCode(credentials.email);
		const user = await json<User>(
			context.put("v1/users/me/email-verification", { data: { code } }),
		);
		return new Api(context, user);
	}

	static async superAdmin(): Promise<Api> {
		return Api.signIn(env.superAdmin);
	}

	private static context(): Promise<APIRequestContext> {
		return request.newContext({
			baseURL: new URL("/api/", env.baseUrl).href,
		});
	}

	async dispose(): Promise<void> {
		await this.context.dispose();
	}

	createCourse(body: CreateCourse): Promise<Course> {
		return json(this.context.post("v1/courses", { data: body }));
	}

	getCourse(courseId: string): Promise<CourseDetail> {
		return json(this.context.get(`v1/courses/${courseId}`));
	}

	async setStatus(
		courseId: string,
		status: Course["status"],
	): Promise<CourseDetail> {
		const course = await this.getCourse(courseId);
		return json(
			this.context.put(`v1/courses/${courseId}`, {
				data: {
					title: course.title,
					description: course.description,
					kind: course.kind,
					variant: course.variant ?? null,
					status,
				},
			}),
		);
	}

	createSection(courseId: string, title: string): Promise<{ id: string }> {
		return json(
			this.context.post(`v1/courses/${courseId}/sections`, {
				data: { title },
			}),
		);
	}

	getSection(sectionId: string): Promise<Section> {
		return json(this.context.get(`v1/sections/${sectionId}`));
	}

	createLesson(sectionId: string, title: string): Promise<{ id: string }> {
		return json(
			this.context.post(`v1/sections/${sectionId}/lessons`, {
				data: { title },
			}),
		);
	}

	renameLesson(lessonId: string, title: string): Promise<unknown> {
		return json(
			this.context.put(`v1/lessons/${lessonId}`, { data: { title } }),
		);
	}

	createElement(
		lessonId: string,
		body: ElementRequest,
	): Promise<LessonElement> {
		return json(
			this.context.post(`v1/lessons/${lessonId}/elements`, { data: body }),
		);
	}

	async uploadAudio(
		elementId: string,
		frequency = 440,
	): Promise<{ id: string }> {
		return json(
			this.context.put(`v1/elements/${elementId}/audio`, {
				multipart: {
					file: {
						name: "tone.wav",
						mimeType: "audio/wav",
						buffer: toneWav(frequency),
					},
				},
			}),
		);
	}

	createQuestion(
		sectionId: string,
		body: QuestionRequest,
	): Promise<{ id: string }> {
		return json(
			this.context.post(`v1/sections/${sectionId}/questions`, { data: body }),
		);
	}

	listUsers(q: string): Promise<UserPage> {
		return json(this.context.get("v1/users", { params: { q } }));
	}

	enrollments(): Promise<{ items: Enrollment[] }> {
		return json(this.context.get("v1/users/me/enrollments"));
	}

	enrollment(courseId: string): Promise<Enrollment> {
		return json(this.context.get(`v1/users/me/enrollments/${courseId}`));
	}

	gamification(): Promise<Gamification> {
		return json(this.context.get("v1/users/me/gamification"));
	}

	sendAttempts(
		attempts: QuizAttempt[],
	): Promise<{ results: QuizAttemptResult[] }> {
		return json(
			this.context.post("v1/users/me/quiz-attempts", { data: { attempts } }),
		);
	}
}

/** An attempt as the browser would send it, passed unless `score` says otherwise. */
export function attempt(
	sectionId: string,
	questionCount: number,
	options: { score?: number; localDate?: string } = {},
): QuizAttempt {
	return {
		id: randomUUID(),
		sectionId,
		questionCount,
		score: options.score ?? questionCount,
		completedAt: new Date().toISOString(),
		localDate: options.localDate ?? today(),
	};
}

/** The body of a successful answer, typed as the caller expects it. */
export async function json<T>(
	response: APIResponse | Promise<APIResponse>,
): Promise<T> {
	const answer = await response;
	expect(
		answer.ok(),
		`${answer.status()} ${answer.url()}: ${await answer.text()}`,
	).toBe(true);
	// The contract types the body; the API's own tests check it matches.
	return (await answer.json()) as T;
}
