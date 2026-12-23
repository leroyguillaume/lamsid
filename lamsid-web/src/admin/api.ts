import { ApiError, api, call } from "@/api/client";
import type {
	AssignableRole,
	Audio,
	CourseStatus,
	CreateCourse,
	ElementRequest,
	QuestionRequest,
	Role,
	UpdateCourse,
} from "@/api/types";
import { logger } from "@/lib/logger";

export const COURSES_PER_PAGE = 20;
export const USERS_PER_PAGE = 20;

export function listCourses(page: number, status: CourseStatus | undefined) {
	return call(
		api.GET("/v1/courses", {
			params: {
				query: {
					page,
					perPage: COURSES_PER_PAGE,
					...(status ? { status } : {}),
				},
			},
		}),
	);
}

export function getCourse(courseId: string) {
	return call(
		api.GET("/v1/courses/{courseId}", { params: { path: { courseId } } }),
	);
}

export function getCoursePackage(courseId: string) {
	return call(
		api.GET("/v1/courses/{courseId}/package", {
			params: { path: { courseId } },
		}),
	);
}

export function createCourse(body: CreateCourse) {
	return call(api.POST("/v1/courses", { body }));
}

export function updateCourse(courseId: string, body: UpdateCourse) {
	return call(
		api.PUT("/v1/courses/{courseId}", {
			params: { path: { courseId } },
			body,
		}),
	);
}

export function deleteCourse(courseId: string) {
	return call(
		api.DELETE("/v1/courses/{courseId}", { params: { path: { courseId } } }),
	);
}

export function getSection(sectionId: string) {
	return call(
		api.GET("/v1/sections/{sectionId}", { params: { path: { sectionId } } }),
	);
}

export function createSection(courseId: string, title: string) {
	return call(
		api.POST("/v1/courses/{courseId}/sections", {
			params: { path: { courseId } },
			body: { title },
		}),
	);
}

export function renameSection(sectionId: string, title: string) {
	return call(
		api.PUT("/v1/sections/{sectionId}", {
			params: { path: { sectionId } },
			body: { title },
		}),
	);
}

export function deleteSection(sectionId: string) {
	return call(
		api.DELETE("/v1/sections/{sectionId}", {
			params: { path: { sectionId } },
		}),
	);
}

export function orderSections(courseId: string, sectionIds: string[]) {
	return call(
		api.PUT("/v1/courses/{courseId}/section-order", {
			params: { path: { courseId } },
			body: { sectionIds },
		}),
	);
}

export function getLesson(lessonId: string) {
	return call(
		api.GET("/v1/lessons/{lessonId}", { params: { path: { lessonId } } }),
	);
}

export function createLesson(sectionId: string, title: string) {
	return call(
		api.POST("/v1/sections/{sectionId}/lessons", {
			params: { path: { sectionId } },
			body: { title },
		}),
	);
}

export function renameLesson(lessonId: string, title: string) {
	return call(
		api.PUT("/v1/lessons/{lessonId}", {
			params: { path: { lessonId } },
			body: { title },
		}),
	);
}

export function deleteLesson(lessonId: string) {
	return call(
		api.DELETE("/v1/lessons/{lessonId}", { params: { path: { lessonId } } }),
	);
}

export function orderLessons(sectionId: string, lessonIds: string[]) {
	return call(
		api.PUT("/v1/sections/{sectionId}/lesson-order", {
			params: { path: { sectionId } },
			body: { lessonIds },
		}),
	);
}

export function createElement(lessonId: string, body: ElementRequest) {
	return call(
		api.POST("/v1/lessons/{lessonId}/elements", {
			params: { path: { lessonId } },
			body,
		}),
	);
}

export function updateElement(elementId: string, body: ElementRequest) {
	return call(
		api.PUT("/v1/elements/{elementId}", {
			params: { path: { elementId } },
			body,
		}),
	);
}

export function deleteElement(elementId: string) {
	return call(
		api.DELETE("/v1/elements/{elementId}", {
			params: { path: { elementId } },
		}),
	);
}

export function orderElements(lessonId: string, elementIds: string[]) {
	return call(
		api.PUT("/v1/lessons/{lessonId}/element-order", {
			params: { path: { lessonId } },
			body: { elementIds },
		}),
	);
}

/** Sends a picked file or a recording as the element's audio, replacing the previous one. */
export async function uploadAudio(
	elementId: string,
	file: Blob,
	fileName: string,
): Promise<Audio> {
	const form = new FormData();
	form.append("file", file, fileName);
	const audio = await call(
		api.PUT("/v1/elements/{elementId}/audio", {
			params: { path: { elementId } },
			// The generated type models the binary part as a string; the
			// serializer below sends the form, Blob included, as it is.
			body: { file: "" },
			bodySerializer: () => form,
		}),
	).catch((error: unknown) => {
		// A proxy refusing the body answers `413` without the API's problem.
		if (error instanceof ApiError && error.status === 413) {
			throw new ApiError(413, "payload_too_large");
		}
		throw error;
	});
	logger.info("admin.audio_uploaded", {
		elementId,
		contentType: audio.contentType,
		byteSize: audio.byteSize,
	});
	return audio;
}

export function createQuestion(sectionId: string, body: QuestionRequest) {
	return call(
		api.POST("/v1/sections/{sectionId}/questions", {
			params: { path: { sectionId } },
			body,
		}),
	);
}

export function updateQuestion(questionId: string, body: QuestionRequest) {
	return call(
		api.PUT("/v1/questions/{questionId}", {
			params: { path: { questionId } },
			body,
		}),
	);
}

export function deleteQuestion(questionId: string) {
	return call(
		api.DELETE("/v1/questions/{questionId}", {
			params: { path: { questionId } },
		}),
	);
}

export function orderQuestions(sectionId: string, questionIds: string[]) {
	return call(
		api.PUT("/v1/sections/{sectionId}/question-order", {
			params: { path: { sectionId } },
			body: { questionIds },
		}),
	);
}

export interface UserQuery {
	page: number;
	q: string;
	role: Role | undefined;
}

export function listUsers({ page, q, role }: UserQuery) {
	return call(
		api.GET("/v1/users", {
			params: {
				query: {
					page,
					perPage: USERS_PER_PAGE,
					...(q ? { q } : {}),
					...(role ? { role } : {}),
				},
			},
		}),
	);
}

export function setUserRole(userId: string, role: AssignableRole) {
	return call(
		api.PUT("/v1/users/{userId}/role", {
			params: { path: { userId } },
			body: { role },
		}),
	);
}
