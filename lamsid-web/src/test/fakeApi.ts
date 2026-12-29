import { HttpResponse, http } from "msw";
import type { components } from "@/api/schema";
import type {
	Badge,
	CourseDetail,
	CoursePackage,
	DailyQuiz,
	DailyQuizAttempt,
	Enrollment,
	Gamification,
	Lesson,
	ProblemCode,
	QuizAttempt,
	Section,
	User,
} from "@/api/types";

type Schemas = components["schemas"];

/**
 * An in-memory Lamsid API for the tests, answering as the OpenAPI contract
 * says: the same routes, bodies, status codes and problem codes, and the
 * learning rules of ARCHITECTURE.md.
 */
export interface FakeApi {
	users: Map<string, { user: User; password: string }>;
	/** The user whose session cookie the browser holds. */
	session: User | undefined;
	courses: CoursePackage[];
	enrollments: Map<string, { enrolledAt: string; completedAt: string | null }>;
	attempts: Map<string, QuizAttempt & { xp: number; recordedAt: string }>;
	dailyAttempts: Map<string, DailyQuizAttempt & { xp: number }>;
	awarded: Map<Badge, string>;
	/** The OpenID Connect provider the server is configured with, if any. */
	oidcProvider: string | undefined;
	/** The problem the next sign-in with the provider answers, if any. */
	nextOidcProblem: ProblemCode | undefined;
	/** Every request the fake answered, as `METHOD /path`. */
	requests: string[];
	/** How many verification codes went out, at sign-up and on request. */
	codesSent: number;
	/** The problem the next request for a verification code answers, if any. */
	nextCodeProblem: ProblemCode | undefined;
}

/** Where the fake sends the browser to sign in. */
export const AUTHORIZATION_URL = "https://id.example.org/authorize?state=s1";

/** The code every verification email of the fake carries. */
export const VERIFICATION_CODE = "246810";

export function createFakeApi(): FakeApi {
	return {
		users: new Map(),
		session: undefined,
		courses: [],
		enrollments: new Map(),
		attempts: new Map(),
		dailyAttempts: new Map(),
		awarded: new Map(),
		oidcProvider: undefined,
		nextOidcProblem: undefined,
		requests: [],
		codesSent: 0,
		nextCodeProblem: undefined,
	};
}

export function addUser(
	fake: FakeApi,
	email: string,
	password: string,
	role: User["role"] = "user",
	emailVerifiedAt: string | null = "2026-12-01T09:05:00Z",
): User {
	const user: User = {
		id: crypto.randomUUID(),
		email,
		role,
		createdAt: "2026-12-01T09:00:00Z",
		emailVerifiedAt,
	};
	fake.users.set(email, { user, password });
	return user;
}

const API = "*/api/v1";
const BADGE_ORDER: Badge[] = [
	"first_section_passed",
	"first_course_completed",
	"ten_sections_passed",
	"seven_day_streak",
	"thirty_day_streak",
];

export function problem(
	status: number,
	code: ProblemCode,
	fields: string[] = [],
) {
	const body: Schemas["Problem"] = {
		title: String(status),
		status,
		code,
		errors: fields.map((field) => ({ field, code: "invalid" })),
	};
	return HttpResponse.json(body, {
		status,
		headers: { "Content-Type": "application/problem+json" },
	});
}

function passes(attempt: QuizAttempt | DailyQuizAttempt): boolean {
	return attempt.score * 5 >= attempt.questionCount * 4;
}

export function courseOf(
	fake: FakeApi,
	courseId: string,
): CoursePackage | undefined {
	return fake.courses.find((c) => c.course.id === courseId);
}

/** A course the signed-in user may see: users see the published ones only. */
function visibleCourse(
	fake: FakeApi,
	courseId: string,
): CoursePackage | undefined {
	const pkg = courseOf(fake, courseId);
	return pkg &&
		(pkg.course.status === "published" || fake.session?.role !== "user")
		? pkg
		: undefined;
}

export function sectionCourse(
	fake: FakeApi,
	sectionId: string,
): CoursePackage | undefined {
	return fake.courses.find((c) => c.sections.some((s) => s.id === sectionId));
}

function passedAt(fake: FakeApi, sectionId: string): string | null {
	const passing = [...fake.attempts.values()]
		.filter((a) => a.sectionId === sectionId && passes(a))
		.map((a) => a.completedAt)
		.sort();
	return passing[0] ?? null;
}

function enrollment(fake: FakeApi, pkg: CoursePackage): Enrollment | undefined {
	const record = fake.enrollments.get(pkg.course.id);
	if (!record) {
		return undefined;
	}
	const passed = pkg.sections.map((s) => passedAt(fake, s.id));
	const lastPassed = passed.findLastIndex((p) => p !== null);
	return {
		course: pkg.course,
		enrolledAt: record.enrolledAt,
		completedAt: record.completedAt,
		sections: pkg.sections.map((s, index) => ({
			sectionId: s.id,
			passedAt: passed[index] ?? null,
			unlocked:
				index === 0 ||
				passed[index - 1] !== null ||
				index < lastPassed ||
				passed[index] !== null,
		})),
	};
}

function enroll(fake: FakeApi, courseId: string, at: string): void {
	if (!fake.enrollments.has(courseId)) {
		fake.enrollments.set(courseId, { enrolledAt: at, completedAt: null });
	}
}

function streak(fake: FakeApi): Schemas["StreakResponse"] {
	const days = [
		...new Set(
			[...fake.attempts.values(), ...fake.dailyAttempts.values()].map(
				(a) => a.localDate,
			),
		),
	].sort();
	let run = 0;
	let last: string | null = null;
	for (const day of days) {
		const gap =
			last === null
				? Number.NaN
				: (Date.parse(day) - Date.parse(last)) / 86_400_000;
		run = gap === 1 ? run + 1 : 1;
		last = day;
	}
	return { days: run, lastDate: last };
}

function dailyRewards(fake: FakeApi): Gamification["dailyQuizzes"] {
	const latest = new Map<DailyQuizAttempt["category"], string>();
	for (const { category, localDate, xp } of fake.dailyAttempts.values()) {
		if (xp > 0 && localDate > (latest.get(category) ?? "")) {
			latest.set(category, localDate);
		}
	}
	return [...latest].map(([category, lastRewardedDate]) => ({
		category,
		lastRewardedDate,
	}));
}

function recordDaily(fake: FakeApi, attempt: DailyQuizAttempt): void {
	if (fake.dailyAttempts.has(attempt.id)) {
		return;
	}
	const rewarded = [...fake.dailyAttempts.values()].some(
		(a) =>
			a.category === attempt.category &&
			a.localDate === attempt.localDate &&
			a.xp > 0,
	);
	fake.dailyAttempts.set(attempt.id, {
		...attempt,
		xp: passes(attempt) && !rewarded ? 10 : 0,
	});
}

function gamification(fake: FakeApi): Gamification {
	return {
		dailyQuizzes: dailyRewards(fake),
		xp: [...fake.attempts.values(), ...fake.dailyAttempts.values()].reduce(
			(sum, a) => sum + a.xp,
			0,
		),
		streak: streak(fake),
		badges: BADGE_ORDER.map((badge) => ({
			badge,
			awardedAt: fake.awarded.get(badge) ?? null,
		})),
	};
}

function award(fake: FakeApi, at: string): void {
	const passedSections = new Set(
		[...fake.attempts.values()].filter(passes).map((a) => a.sectionId),
	);
	const completed = [...fake.enrollments.values()].some(
		(e) => e.completedAt !== null,
	);
	const days = streak(fake).days;
	const earned: Record<Badge, boolean> = {
		first_section_passed: passedSections.size >= 1,
		ten_sections_passed: passedSections.size >= 10,
		first_course_completed: completed,
		seven_day_streak: days >= 7,
		thirty_day_streak: days >= 30,
	};
	for (const badge of BADGE_ORDER) {
		if (earned[badge] && !fake.awarded.has(badge)) {
			fake.awarded.set(badge, at);
		}
	}
}

function record(
	fake: FakeApi,
	attempt: QuizAttempt,
	now: string,
): Schemas["QuizAttemptOutcome"] {
	if (fake.attempts.has(attempt.id)) {
		return "recorded";
	}
	const pkg = sectionCourse(fake, attempt.sectionId);
	if (!pkg) {
		return "section_not_found";
	}
	const firstPass =
		passes(attempt) && passedAt(fake, attempt.sectionId) === null;
	fake.attempts.set(attempt.id, {
		...attempt,
		xp: passes(attempt) ? (firstPass ? 50 : 10) : 0,
		recordedAt: now,
	});
	enroll(fake, pkg.course.id, now);
	const record = fake.enrollments.get(pkg.course.id);
	if (
		record &&
		record.completedAt === null &&
		pkg.sections.every((s) => passedAt(fake, s.id) !== null)
	) {
		record.completedAt = now;
	}
	award(fake, now);
	return "recorded";
}

export function courseDetail(pkg: CoursePackage): CourseDetail {
	return {
		...pkg.course,
		sections: pkg.sections.map((s) => ({
			id: s.id,
			title: s.title,
			lessons: s.lessons.map((l) => ({ id: l.id, title: l.title })),
			questionCount: s.questions.length,
		})),
	};
}

export function page<T>(items: T[], url: URL) {
	const pageNumber = Number(url.searchParams.get("page") ?? "1");
	const perPage = Number(url.searchParams.get("perPage") ?? "50");
	return {
		items: items.slice((pageNumber - 1) * perPage, pageNumber * perPage),
		page: pageNumber,
		perPage,
		total: items.length,
	};
}

/** The routes of the contract that the learner side uses. */
export function handlers(fake: FakeApi) {
	const guard = (request: Request) => {
		fake.requests.push(
			`${request.method} ${new URL(request.url).pathname.replace(/^\/api/, "")}`,
		);
		return fake.session;
	};
	return [
		http.post(`${API}/users`, async ({ request }) => {
			guard(request);
			const body = (await request.json()) as Schemas["CreateUserRequest"];
			if (body.password.length < 8 || !body.email.includes("@")) {
				return problem(422, "validation_failed");
			}
			if (fake.users.has(body.email.toLowerCase())) {
				return problem(409, "email_taken");
			}
			fake.session = addUser(
				fake,
				body.email.toLowerCase(),
				body.password,
				"user",
				null,
			);
			fake.codesSent += 1;
			return HttpResponse.json(fake.session satisfies User, { status: 201 });
		}),
		http.post(`${API}/users/me/email-verification-codes`, ({ request }) => {
			const user = guard(request);
			if (!user) {
				return problem(401, "not_authenticated");
			}
			if (user.emailVerifiedAt) {
				return problem(409, "email_already_verified");
			}
			const refusal = fake.nextCodeProblem;
			fake.nextCodeProblem = undefined;
			if (refusal) {
				return problem(refusal === "too_many_requests" ? 429 : 502, refusal);
			}
			fake.codesSent += 1;
			return new HttpResponse(null, { status: 204 });
		}),
		http.put(`${API}/users/me/email-verification`, async ({ request }) => {
			const user = guard(request);
			if (!user) {
				return problem(401, "not_authenticated");
			}
			const body = (await request.json()) as Schemas["VerifyEmailRequest"];
			if (!user.emailVerifiedAt && body.code !== VERIFICATION_CODE) {
				return problem(422, "verification_code_invalid");
			}
			user.emailVerifiedAt ??= "2026-12-20T10:00:00Z";
			return HttpResponse.json(user satisfies User);
		}),
		http.post(`${API}/sessions`, async ({ request }) => {
			guard(request);
			const body = (await request.json()) as Schemas["CreateSessionRequest"];
			const account = fake.users.get(body.email.toLowerCase());
			if (!account || account.password !== body.password) {
				return problem(401, "invalid_credentials");
			}
			fake.session = account.user;
			const session: Schemas["SessionResponse"] = {
				user: account.user,
				expiresAt: "2027-01-12T00:00:00Z",
			};
			return HttpResponse.json(session, { status: 201 });
		}),
		http.get(`${API}/sign-in-options`, ({ request }) => {
			guard(request);
			const body: Schemas["SignInOptionsResponse"] = {
				oidc: fake.oidcProvider ? { providerName: fake.oidcProvider } : null,
			};
			return HttpResponse.json(body);
		}),
		http.post(`${API}/oidc-sign-ins`, ({ request }) => {
			guard(request);
			if (fake.nextOidcProblem) {
				return problem(502, fake.nextOidcProblem);
			}
			const body: Schemas["OidcSignInResponse"] = {
				authorizationUrl: AUTHORIZATION_URL,
			};
			return HttpResponse.json(body);
		}),
		http.post(`${API}/oidc-sessions`, async ({ request }) => {
			guard(request);
			const body =
				(await request.json()) as Schemas["CreateOidcSessionRequest"];
			if (fake.nextOidcProblem) {
				return problem(422, fake.nextOidcProblem);
			}
			if (body.code !== "c1" || body.state !== "s1") {
				return problem(422, "oidc_sign_in_expired");
			}
			fake.session = addUser(fake, "amine@example.org", "");
			const session: Schemas["SessionResponse"] = {
				user: fake.session,
				expiresAt: "2027-01-12T00:00:00Z",
			};
			return HttpResponse.json(session, { status: 201 });
		}),
		http.delete(`${API}/sessions/current`, ({ request }) => {
			guard(request);
			fake.session = undefined;
			return new HttpResponse(null, { status: 204 });
		}),
		http.get(`${API}/users/me`, ({ request }) => {
			const user = guard(request);
			return user
				? HttpResponse.json(user satisfies User)
				: problem(401, "not_authenticated");
		}),
		http.get(`${API}/users/me/gamification`, ({ request }) => {
			if (!guard(request)) {
				return problem(401, "not_authenticated");
			}
			return HttpResponse.json(gamification(fake) satisfies Gamification);
		}),
		http.get(`${API}/users/me/enrollments`, ({ request }) => {
			if (!guard(request)) {
				return problem(401, "not_authenticated");
			}
			const items = [...fake.enrollments.keys()]
				.reverse()
				.flatMap((courseId) => {
					const pkg = courseOf(fake, courseId);
					const found = pkg ? enrollment(fake, pkg) : undefined;
					return found ? [found] : [];
				});
			const body: Schemas["EnrollmentResponsePage"] = page(
				items,
				new URL(request.url),
			);
			return HttpResponse.json(body);
		}),
		http.get(`${API}/users/me/enrollments/:courseId`, ({ request, params }) => {
			if (!guard(request)) {
				return problem(401, "not_authenticated");
			}
			const pkg = courseOf(fake, String(params.courseId));
			const found = pkg ? enrollment(fake, pkg) : undefined;
			return found
				? HttpResponse.json(found satisfies Enrollment)
				: problem(404, "not_found");
		}),
		http.put(`${API}/users/me/enrollments/:courseId`, ({ request, params }) => {
			if (!guard(request)) {
				return problem(401, "not_authenticated");
			}
			const pkg = courseOf(fake, String(params.courseId));
			if (!pkg) {
				return problem(404, "not_found");
			}
			const existed = fake.enrollments.has(pkg.course.id);
			enroll(fake, pkg.course.id, new Date().toISOString());
			return HttpResponse.json(
				enrollment(fake, pkg) satisfies Enrollment | undefined,
				{
					status: existed ? 200 : 201,
				},
			);
		}),
		http.post(`${API}/users/me/quiz-attempts`, async ({ request }) => {
			if (!guard(request)) {
				return problem(401, "not_authenticated");
			}
			const body =
				(await request.json()) as Schemas["CreateQuizAttemptsRequest"];
			if (
				body.attempts.length < 1 ||
				body.attempts.length > 100 ||
				body.attempts.some(
					(a) => a.score > a.questionCount || a.questionCount < 1,
				)
			) {
				return problem(422, "validation_failed");
			}
			const now = new Date().toISOString();
			const response: Schemas["CreateQuizAttemptsResponse"] = {
				results: body.attempts.map((attempt) => ({
					id: attempt.id,
					outcome: record(fake, attempt, now),
				})),
			};
			return HttpResponse.json(response);
		}),
		http.get(
			`${API}/users/me/daily-quizzes/:category`,
			({ request, params }) => {
				if (!guard(request)) {
					return problem(401, "not_authenticated");
				}
				const { category } = params;
				if (
					category !== "literary" &&
					category !== "darija" &&
					category !== "islam"
				) {
					return problem(404, "not_found");
				}
				const body: DailyQuiz = {
					category,
					questions: fake.courses
						.filter(
							({ course }) => (course.variant ?? course.kind) === category,
						)
						.flatMap((pkg) => pkg.sections)
						.filter((s) => passedAt(fake, s.id) !== null)
						.flatMap((s) => s.questions)
						.slice(0, 35),
				};
				return HttpResponse.json(body);
			},
		),
		http.post(`${API}/users/me/daily-quiz-attempts`, async ({ request }) => {
			if (!guard(request)) {
				return problem(401, "not_authenticated");
			}
			const body =
				(await request.json()) as Schemas["CreateDailyQuizAttemptsRequest"];
			for (const attempt of body.attempts) {
				recordDaily(fake, attempt);
			}
			award(fake, new Date().toISOString());
			return new HttpResponse(null, { status: 204 });
		}),
		http.get(`${API}/courses`, ({ request }) => {
			if (!guard(request)) {
				return problem(401, "not_authenticated");
			}
			const url = new URL(request.url);
			const status =
				fake.session?.role === "user"
					? "published"
					: url.searchParams.get("status");
			const courses = fake.courses
				.map((c) => c.course)
				.filter((c) => status === null || c.status === status);
			const body: Schemas["CourseResponsePage"] = page(courses, url);
			return HttpResponse.json(body);
		}),
		http.get(`${API}/courses/:courseId`, ({ request, params }) => {
			if (!guard(request)) {
				return problem(401, "not_authenticated");
			}
			const pkg = visibleCourse(fake, String(params.courseId));
			return pkg
				? HttpResponse.json(courseDetail(pkg) satisfies CourseDetail)
				: problem(404, "not_found");
		}),
		http.get(`${API}/courses/:courseId/package`, ({ request, params }) => {
			if (!guard(request)) {
				return problem(401, "not_authenticated");
			}
			const pkg = visibleCourse(fake, String(params.courseId));
			return pkg
				? HttpResponse.json(pkg satisfies CoursePackage)
				: problem(404, "not_found");
		}),
		http.get(`${API}/sections/:sectionId`, ({ request, params }) => {
			if (!guard(request)) {
				return problem(401, "not_authenticated");
			}
			const sectionId = String(params.sectionId);
			const pkg = sectionCourse(fake, sectionId);
			const found = pkg?.sections.find((s) => s.id === sectionId);
			if (!pkg || !found) {
				return problem(404, "not_found");
			}
			const body: Section = {
				id: found.id,
				courseId: pkg.course.id,
				title: found.title,
				lessons: found.lessons.map((l) => ({ id: l.id, title: l.title })),
				questions: found.questions,
			};
			return HttpResponse.json(body);
		}),
		http.get(`${API}/lessons/:lessonId`, ({ request, params }) => {
			if (!guard(request)) {
				return problem(401, "not_authenticated");
			}
			const lesson = fake.courses
				.flatMap((c) => c.sections.flatMap((s) => s.lessons))
				.find((l) => l.id === params.lessonId);
			return lesson
				? HttpResponse.json(lesson satisfies Lesson)
				: problem(404, "not_found");
		}),
		http.get(`${API}/audios/:audioId`, ({ request, params }) => {
			if (!guard(request)) {
				return problem(401, "not_authenticated");
			}
			const found = fake.courses
				.flatMap((c) => c.audios)
				.find((a) => a.id === params.audioId);
			if (!found) {
				return problem(404, "not_found");
			}
			return new HttpResponse(new Uint8Array(found.byteSize), {
				headers: {
					"Content-Type": found.contentType,
					"Cache-Control": "private, max-age=31536000, immutable",
				},
			});
		}),
	];
}
