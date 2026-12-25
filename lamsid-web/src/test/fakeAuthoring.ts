// The authoring and user-management routes of the in-memory API: the
// contract's admin side, over the same courses the learner routes read.
import { HttpResponse, http } from "msw";
import type { components } from "@/api/schema";
import type {
	Audio,
	CourseKind,
	CoursePackage,
	ElementRequest,
	Lesson,
	LessonElement,
	PackageSection,
	Question,
	QuestionRequest,
	Role,
	Section,
	User,
} from "@/api/types";
import { audioChoices } from "@/learning/questions";
import { hasRole } from "@/session/roles";
import { type FakeApi, page, problem, sectionCourse } from "@/test/fakeApi";

type Schemas = components["schemas"];

const API = "*/api/v1";
const AUDIO_MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED: Record<CourseKind, readonly LessonElement["kind"][]> = {
	arabic: ["letter", "phrase", "text"],
	islam: ["phrase", "verse", "text"],
};

interface Found<T> {
	pkg: CoursePackage;
	section: PackageSection;
	item: T;
}

function sections(fake: FakeApi) {
	return fake.courses.flatMap((pkg) =>
		pkg.sections.map((section) => ({ pkg, section })),
	);
}

function findLesson(
	fake: FakeApi,
	lessonId: string,
): Found<Lesson> | undefined {
	for (const { pkg, section } of sections(fake)) {
		const item = section.lessons.find((l) => l.id === lessonId);
		if (item) {
			return { pkg, section, item };
		}
	}
	return undefined;
}

function findElement(
	fake: FakeApi,
	elementId: string,
): (Found<LessonElement> & { lesson: Lesson }) | undefined {
	for (const { pkg, section } of sections(fake)) {
		for (const lesson of section.lessons) {
			const item = lesson.elements.find((e) => e.id === elementId);
			if (item) {
				return { pkg, section, lesson, item };
			}
		}
	}
	return undefined;
}

function findQuestion(
	fake: FakeApi,
	questionId: string,
): Found<Question> | undefined {
	for (const { pkg, section } of sections(fake)) {
		const item = section.questions.find((q) => q.id === questionId);
		if (item) {
			return { pkg, section, item };
		}
	}
	return undefined;
}

function courseElements(pkg: CoursePackage): LessonElement[] {
	return pkg.sections.flatMap((s) => s.lessons.flatMap((l) => l.elements));
}

/** Brings the copies a package holds in step with its elements, and bumps its version. */
function touch(pkg: CoursePackage): void {
	const elements = new Map(courseElements(pkg).map((e) => [e.id, e]));
	for (const section of pkg.sections) {
		section.questions = section.questions.map((question) => ({
			...question,
			source:
				elements.get(question.source?.id ?? "") ?? question.source ?? null,
			choices: question.choices.map((choice) =>
				choice.elementId
					? { ...choice, audio: elements.get(choice.elementId)?.audio ?? null }
					: choice,
			),
		}));
	}
	pkg.audios = [...elements.values()].flatMap((e) =>
		e.audio ? [e.audio] : [],
	);
	pkg.version += 1;
	pkg.course.packageVersion = pkg.version;
	pkg.course.updatedAt = new Date().toISOString();
}

function sameIds(current: readonly { id: string }[], ids: readonly string[]) {
	return (
		ids.length === current.length &&
		new Set(ids).size === ids.length &&
		current.every((item) => ids.includes(item.id))
	);
}

function reorder<T extends { id: string }>(items: T[], ids: string[]): T[] {
	return ids.flatMap((id) => items.filter((item) => item.id === id));
}

function invalidTitle(title: string): boolean {
	return title.trim().length < 1 || title.length > 200;
}

function sectionBody(pkg: CoursePackage, section: PackageSection): Section {
	return {
		id: section.id,
		courseId: pkg.course.id,
		title: section.title,
		lessons: section.lessons.map((l) => ({ id: l.id, title: l.title })),
		questions: section.questions,
	};
}

function elementFrom(
	request: ElementRequest,
	id: string,
	lessonId: string,
	audio: Audio | null,
): LessonElement {
	return {
		...request,
		id,
		lessonId,
		audio: request.kind === "text" ? null : audio,
	};
}

/** The checks the API makes on a question, as a problem response, if one fails. */
function questionProblem(
	pkg: CoursePackage,
	body: QuestionRequest,
): Response | undefined {
	if (body.kind === "list") {
		return body.prompt?.trim() && body.choices.every((c) => c.text?.trim())
			? undefined
			: problem(422, "validation_failed", ["prompt"]);
	}
	const elements = new Map(courseElements(pkg).map((e) => [e.id, e]));
	const source = elements.get(body.sourceElementId ?? "");
	if (!source) {
		return problem(422, "validation_failed", ["sourceElementId"]);
	}
	if (source.kind === "text") {
		return problem(409, "kind_not_allowed");
	}
	if (
		body.choices.length < 2 ||
		body.choices.length > 6 ||
		body.choices.filter((c) => c.correct).length !== 1
	) {
		return problem(422, "validation_failed", ["choices"]);
	}
	const audio = audioChoices(body.kind);
	const bad = body.choices.findIndex((choice) =>
		audio
			? !choice.elementId || !elements.has(choice.elementId)
			: !choice.text?.trim(),
	);
	return bad === -1
		? undefined
		: problem(422, "validation_failed", [
				`choices[${bad}].${audio ? "elementId" : "text"}`,
			]);
}

function questionFrom(
	pkg: CoursePackage,
	sectionId: string,
	id: string,
	body: QuestionRequest,
): Question {
	const elements = new Map(courseElements(pkg).map((e) => [e.id, e]));
	const source = elements.get(body.sourceElementId ?? "");
	if (!source && body.kind !== "list") {
		throw new Error("the source was checked");
	}
	return {
		id,
		sectionId,
		kind: body.kind,
		source: source ?? null,
		prompt: body.prompt ?? null,
		sourceForm: body.sourceForm ?? null,
		choices: body.choices.map((choice) =>
			audioChoices(body.kind)
				? {
						correct: choice.correct,
						text: null,
						elementId: choice.elementId ?? null,
						audio: elements.get(choice.elementId ?? "")?.audio ?? null,
						accepted: [],
					}
				: {
						correct: choice.correct,
						text: choice.text ?? null,
						elementId: null,
						audio: null,
						accepted: choice.accepted ?? [],
					},
		),
	};
}

function usedBy(pkg: CoursePackage, elementId: string): Question[] {
	return pkg.sections.flatMap((s) =>
		s.questions.filter(
			(q) =>
				q.source?.id === elementId ||
				q.choices.some((c) => c.elementId === elementId),
		),
	);
}

export function authoringHandlers(fake: FakeApi) {
	/** The problem to answer when the caller is below `role`, if they are. */
	const deny = (request: Request, role: Role): Response | undefined => {
		fake.requests.push(
			`${request.method} ${new URL(request.url).pathname.replace(/^\/api/, "")}`,
		);
		if (!fake.session) {
			return problem(401, "not_authenticated");
		}
		return hasRole(fake.session.role, role)
			? undefined
			: problem(403, "forbidden");
	};

	return [
		http.get(`${API}/users`, ({ request }) => {
			const denied = deny(request, "super_admin");
			if (denied) {
				return denied;
			}
			const url = new URL(request.url);
			const q = url.searchParams.get("q")?.toLowerCase();
			const role = url.searchParams.get("role");
			const users = [...fake.users.values()]
				.map((account) => account.user)
				.filter(
					(u) => (!q || u.email.includes(q)) && (!role || u.role === role),
				)
				.sort((a, b) => a.email.localeCompare(b.email));
			const body: Schemas["UserResponsePage"] = page(users, url);
			return HttpResponse.json(body);
		}),
		http.put(`${API}/users/:userId/role`, async ({ request, params }) => {
			const denied = deny(request, "super_admin");
			if (denied) {
				return denied;
			}
			const body = (await request.json()) as Schemas["UpdateUserRoleRequest"];
			const account = [...fake.users.values()].find(
				(a) => a.user.id === params.userId,
			);
			if (!account) {
				return problem(404, "not_found");
			}
			if (account.user.role === "super_admin") {
				return problem(409, "super_admin_locked");
			}
			account.user = { ...account.user, role: body.role };
			return HttpResponse.json(account.user satisfies User);
		}),
		http.post(`${API}/courses`, async ({ request }) => {
			const denied = deny(request, "admin");
			if (denied) {
				return denied;
			}
			const body = (await request.json()) as Schemas["CreateCourseRequest"];
			if (
				invalidTitle(body.title) ||
				(body.kind === "arabic") !== !!body.variant
			) {
				return problem(422, "validation_failed", ["title"]);
			}
			const now = new Date().toISOString();
			const pkg: CoursePackage = {
				version: 1,
				course: {
					id: crypto.randomUUID(),
					kind: body.kind,
					variant: body.variant ?? null,
					title: body.title,
					description: body.description,
					status: "draft",
					packageVersion: 1,
					createdAt: now,
					updatedAt: now,
				},
				sections: [],
				audios: [],
			};
			fake.courses.push(pkg);
			return HttpResponse.json(pkg.course, { status: 201 });
		}),
		http.put(`${API}/course-order`, async ({ request }) => {
			const denied = deny(request, "admin");
			if (denied) {
				return denied;
			}
			const { courseIds } =
				(await request.json()) as Schemas["UpdateCourseOrderRequest"];
			const courses = fake.courses.map((c) => c.course);
			if (!sameIds(courses, courseIds)) {
				return problem(422, "validation_failed", ["courseIds"]);
			}
			fake.courses.sort(
				(a, b) =>
					courseIds.indexOf(a.course.id) - courseIds.indexOf(b.course.id),
			);
			return new HttpResponse(null, { status: 204 });
		}),
		http.put(`${API}/courses/:courseId`, async ({ request, params }) => {
			const denied = deny(request, "admin");
			if (denied) {
				return denied;
			}
			const body = (await request.json()) as Schemas["UpdateCourseRequest"];
			const pkg = fake.courses.find((c) => c.course.id === params.courseId);
			if (!pkg) {
				return problem(404, "not_found");
			}
			if (invalidTitle(body.title)) {
				return problem(422, "validation_failed", ["title"]);
			}
			if (
				courseElements(pkg).some((e) => !ALLOWED[body.kind].includes(e.kind))
			) {
				return problem(409, "kind_not_allowed");
			}
			pkg.course = {
				...pkg.course,
				title: body.title,
				description: body.description,
				kind: body.kind,
				variant: body.variant ?? null,
				status: body.status,
			};
			touch(pkg);
			return HttpResponse.json(pkg.course);
		}),
		http.delete(`${API}/courses/:courseId`, ({ request, params }) => {
			const denied = deny(request, "admin");
			if (denied) {
				return denied;
			}
			fake.courses = fake.courses.filter(
				(c) => c.course.id !== params.courseId,
			);
			fake.enrollments.delete(String(params.courseId));
			return new HttpResponse(null, { status: 204 });
		}),
		http.post(
			`${API}/courses/:courseId/sections`,
			async ({ request, params }) => {
				const denied = deny(request, "admin");
				if (denied) {
					return denied;
				}
				const body = (await request.json()) as Schemas["CreateSectionRequest"];
				const pkg = fake.courses.find((c) => c.course.id === params.courseId);
				if (!pkg) {
					return problem(404, "not_found");
				}
				if (invalidTitle(body.title)) {
					return problem(422, "validation_failed", ["title"]);
				}
				const section: PackageSection = {
					id: crypto.randomUUID(),
					title: body.title,
					lessons: [],
					questions: [],
				};
				pkg.sections.push(section);
				touch(pkg);
				return HttpResponse.json(sectionBody(pkg, section), { status: 201 });
			},
		),
		http.put(
			`${API}/courses/:courseId/section-order`,
			async ({ request, params }) => {
				const denied = deny(request, "admin");
				if (denied) {
					return denied;
				}
				const body =
					(await request.json()) as Schemas["UpdateSectionOrderRequest"];
				const pkg = fake.courses.find((c) => c.course.id === params.courseId);
				if (!pkg) {
					return problem(404, "not_found");
				}
				if (!sameIds(pkg.sections, body.sectionIds)) {
					return problem(422, "validation_failed", ["sectionIds"]);
				}
				pkg.sections = reorder(pkg.sections, body.sectionIds);
				touch(pkg);
				return new HttpResponse(null, { status: 204 });
			},
		),
		http.put(`${API}/sections/:sectionId`, async ({ request, params }) => {
			const denied = deny(request, "admin");
			if (denied) {
				return denied;
			}
			const body = (await request.json()) as Schemas["UpdateSectionRequest"];
			const pkg = sectionCourse(fake, String(params.sectionId));
			const section = pkg?.sections.find((s) => s.id === params.sectionId);
			if (!pkg || !section) {
				return problem(404, "not_found");
			}
			if (invalidTitle(body.title)) {
				return problem(422, "validation_failed", ["title"]);
			}
			section.title = body.title;
			touch(pkg);
			return HttpResponse.json(sectionBody(pkg, section));
		}),
		http.delete(`${API}/sections/:sectionId`, ({ request, params }) => {
			const denied = deny(request, "admin");
			if (denied) {
				return denied;
			}
			const pkg = sectionCourse(fake, String(params.sectionId));
			const section = pkg?.sections.find((s) => s.id === params.sectionId);
			if (!pkg || !section) {
				return new HttpResponse(null, { status: 204 });
			}
			const inside = new Set(
				section.lessons.flatMap((l) => l.elements.map((e) => e.id)),
			);
			const usedElsewhere = pkg.sections
				.filter((s) => s !== section)
				.some((s) =>
					s.questions.some(
						(q) =>
							inside.has(q.source?.id ?? "") ||
							q.choices.some((c) => inside.has(c.elementId ?? "")),
					),
				);
			if (usedElsewhere) {
				return problem(409, "element_in_use");
			}
			pkg.sections = pkg.sections.filter((s) => s !== section);
			touch(pkg);
			return new HttpResponse(null, { status: 204 });
		}),
		http.put(
			`${API}/sections/:sectionId/lesson-order`,
			async ({ request, params }) => {
				const denied = deny(request, "admin");
				if (denied) {
					return denied;
				}
				const body =
					(await request.json()) as Schemas["UpdateLessonOrderRequest"];
				const pkg = sectionCourse(fake, String(params.sectionId));
				const section = pkg?.sections.find((s) => s.id === params.sectionId);
				if (!pkg || !section) {
					return problem(404, "not_found");
				}
				if (!sameIds(section.lessons, body.lessonIds)) {
					return problem(422, "validation_failed", ["lessonIds"]);
				}
				section.lessons = reorder(section.lessons, body.lessonIds);
				touch(pkg);
				return new HttpResponse(null, { status: 204 });
			},
		),
		http.put(
			`${API}/sections/:sectionId/question-order`,
			async ({ request, params }) => {
				const denied = deny(request, "admin");
				if (denied) {
					return denied;
				}
				const body =
					(await request.json()) as Schemas["UpdateQuestionOrderRequest"];
				const pkg = sectionCourse(fake, String(params.sectionId));
				const section = pkg?.sections.find((s) => s.id === params.sectionId);
				if (!pkg || !section) {
					return problem(404, "not_found");
				}
				if (!sameIds(section.questions, body.questionIds)) {
					return problem(422, "validation_failed", ["questionIds"]);
				}
				section.questions = reorder(section.questions, body.questionIds);
				touch(pkg);
				return new HttpResponse(null, { status: 204 });
			},
		),
		http.post(
			`${API}/sections/:sectionId/lessons`,
			async ({ request, params }) => {
				const denied = deny(request, "admin");
				if (denied) {
					return denied;
				}
				const body = (await request.json()) as Schemas["CreateLessonRequest"];
				const pkg = sectionCourse(fake, String(params.sectionId));
				const section = pkg?.sections.find((s) => s.id === params.sectionId);
				if (!pkg || !section) {
					return problem(404, "not_found");
				}
				if (invalidTitle(body.title)) {
					return problem(422, "validation_failed", ["title"]);
				}
				const lesson: Lesson = {
					id: crypto.randomUUID(),
					sectionId: section.id,
					courseId: pkg.course.id,
					title: body.title,
					elements: [],
				};
				section.lessons.push(lesson);
				touch(pkg);
				return HttpResponse.json(lesson, { status: 201 });
			},
		),
		http.put(`${API}/lessons/:lessonId`, async ({ request, params }) => {
			const denied = deny(request, "admin");
			if (denied) {
				return denied;
			}
			const body = (await request.json()) as Schemas["UpdateLessonRequest"];
			const found = findLesson(fake, String(params.lessonId));
			if (!found) {
				return problem(404, "not_found");
			}
			if (invalidTitle(body.title)) {
				return problem(422, "validation_failed", ["title"]);
			}
			found.item.title = body.title;
			touch(found.pkg);
			return HttpResponse.json(found.item);
		}),
		http.delete(`${API}/lessons/:lessonId`, ({ request, params }) => {
			const denied = deny(request, "admin");
			if (denied) {
				return denied;
			}
			const found = findLesson(fake, String(params.lessonId));
			if (found) {
				if (found.item.elements.some((e) => usedBy(found.pkg, e.id).length)) {
					return problem(409, "element_in_use");
				}
				found.section.lessons = found.section.lessons.filter(
					(l) => l !== found.item,
				);
				touch(found.pkg);
			}
			return new HttpResponse(null, { status: 204 });
		}),
		http.put(
			`${API}/lessons/:lessonId/element-order`,
			async ({ request, params }) => {
				const denied = deny(request, "admin");
				if (denied) {
					return denied;
				}
				const body =
					(await request.json()) as Schemas["UpdateElementOrderRequest"];
				const found = findLesson(fake, String(params.lessonId));
				if (!found) {
					return problem(404, "not_found");
				}
				if (!sameIds(found.item.elements, body.elementIds)) {
					return problem(422, "validation_failed", ["elementIds"]);
				}
				found.item.elements = reorder(found.item.elements, body.elementIds);
				touch(found.pkg);
				return new HttpResponse(null, { status: 204 });
			},
		),
		http.post(
			`${API}/lessons/:lessonId/elements`,
			async ({ request, params }) => {
				const denied = deny(request, "admin");
				if (denied) {
					return denied;
				}
				const body = (await request.json()) as ElementRequest;
				const found = findLesson(fake, String(params.lessonId));
				if (!found) {
					return problem(404, "not_found");
				}
				if (!ALLOWED[found.pkg.course.kind].includes(body.kind)) {
					return problem(409, "kind_not_allowed");
				}
				const element = elementFrom(
					body,
					crypto.randomUUID(),
					found.item.id,
					null,
				);
				found.item.elements.push(element);
				touch(found.pkg);
				return HttpResponse.json(element, { status: 201 });
			},
		),
		http.put(`${API}/elements/:elementId`, async ({ request, params }) => {
			const denied = deny(request, "admin");
			if (denied) {
				return denied;
			}
			const body = (await request.json()) as ElementRequest;
			const found = findElement(fake, String(params.elementId));
			if (!found) {
				return problem(404, "not_found");
			}
			if (!ALLOWED[found.pkg.course.kind].includes(body.kind)) {
				return problem(409, "kind_not_allowed");
			}
			if (
				body.kind === "text" &&
				(found.item.audio || usedBy(found.pkg, found.item.id).length)
			) {
				return problem(409, "element_in_use");
			}
			const element = elementFrom(
				body,
				found.item.id,
				found.lesson.id,
				found.item.audio ?? null,
			);
			found.lesson.elements = found.lesson.elements.map((e) =>
				e.id === element.id ? element : e,
			);
			touch(found.pkg);
			return HttpResponse.json(element);
		}),
		http.delete(`${API}/elements/:elementId`, ({ request, params }) => {
			const denied = deny(request, "admin");
			if (denied) {
				return denied;
			}
			const found = findElement(fake, String(params.elementId));
			if (found) {
				if (usedBy(found.pkg, found.item.id).length) {
					return problem(409, "element_in_use");
				}
				found.lesson.elements = found.lesson.elements.filter(
					(e) => e !== found.item,
				);
				touch(found.pkg);
			}
			return new HttpResponse(null, { status: 204 });
		}),
		http.put(
			`${API}/elements/:elementId/audio`,
			async ({ request, params }) => {
				const denied = deny(request, "admin");
				if (denied) {
					return denied;
				}
				const found = findElement(fake, String(params.elementId));
				if (!found) {
					return problem(404, "not_found");
				}
				if (found.item.kind === "text") {
					return problem(409, "kind_not_allowed");
				}
				const form = await request.formData();
				const file = form.get("file");
				if (!(file instanceof Blob) || !file.type.startsWith("audio/")) {
					return problem(415, "unsupported_media_type");
				}
				if (file.size > AUDIO_MAX_BYTES) {
					return problem(413, "payload_too_large");
				}
				const audio: Audio = {
					id: crypto.randomUUID(),
					contentType: file.type,
					byteSize: file.size,
				};
				const element: LessonElement = { ...found.item, audio };
				found.lesson.elements = found.lesson.elements.map((e) =>
					e.id === element.id ? element : e,
				);
				touch(found.pkg);
				return HttpResponse.json(audio);
			},
		),
		http.post(
			`${API}/sections/:sectionId/questions`,
			async ({ request, params }) => {
				const denied = deny(request, "admin");
				if (denied) {
					return denied;
				}
				const body = (await request.json()) as QuestionRequest;
				const pkg = sectionCourse(fake, String(params.sectionId));
				const section = pkg?.sections.find((s) => s.id === params.sectionId);
				if (!pkg || !section) {
					return problem(404, "not_found");
				}
				const refused = questionProblem(pkg, body);
				if (refused) {
					return refused;
				}
				const question = questionFrom(
					pkg,
					section.id,
					crypto.randomUUID(),
					body,
				);
				section.questions.push(question);
				touch(pkg);
				return HttpResponse.json(question, { status: 201 });
			},
		),
		http.put(`${API}/questions/:questionId`, async ({ request, params }) => {
			const denied = deny(request, "admin");
			if (denied) {
				return denied;
			}
			const body = (await request.json()) as QuestionRequest;
			const found = findQuestion(fake, String(params.questionId));
			if (!found) {
				return problem(404, "not_found");
			}
			const refused = questionProblem(found.pkg, body);
			if (refused) {
				return refused;
			}
			const question = questionFrom(
				found.pkg,
				found.section.id,
				found.item.id,
				body,
			);
			found.section.questions = found.section.questions.map((q) =>
				q.id === question.id ? question : q,
			);
			touch(found.pkg);
			return HttpResponse.json(question);
		}),
		http.delete(`${API}/questions/:questionId`, ({ request, params }) => {
			const denied = deny(request, "admin");
			if (denied) {
				return denied;
			}
			const found = findQuestion(fake, String(params.questionId));
			if (found) {
				found.section.questions = found.section.questions.filter(
					(q) => q !== found.item,
				);
				touch(found.pkg);
			}
			return new HttpResponse(null, { status: 204 });
		}),
	];
}
