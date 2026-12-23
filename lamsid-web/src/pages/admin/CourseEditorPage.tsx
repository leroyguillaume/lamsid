import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import {
	Link,
	NavLink,
	Outlet,
	useOutletContext,
	useParams,
} from "react-router";
import { getCourse, updateCourse } from "@/admin/api";
import { useAction } from "@/admin/useAction";
import type { CourseDetail, CourseStatus } from "@/api/types";
import { FormError } from "@/components/admin/Fields";
import { Icon } from "@/components/Icon";
import { ErrorState, Loading } from "@/components/Status";
import { courseCategory } from "@/learning/category";
import { useResource } from "@/lib/useResource";

export interface EditorContext {
	course: CourseDetail;
	/** Loads the course again, after a change to its outline. */
	reload: () => void;
}

/** The course being edited, for the screens inside its editor. */
export function useEditor(): EditorContext {
	return useOutletContext<EditorContext>();
}

const STATUSES: readonly CourseStatus[] = ["draft", "published"];

function StatusToggle({ course, reload }: EditorContext) {
	const { t } = useTranslation();
	const { busy, message, run } = useAction();
	const change = (status: CourseStatus) =>
		run(async () => {
			await updateCourse(course.id, {
				title: course.title,
				description: course.description,
				kind: course.kind,
				variant: course.variant ?? null,
				status,
			});
			reload();
		});
	return (
		<div className="status-toggle">
			<fieldset className="toggle" aria-label={t("admin.status.label")}>
				{STATUSES.map((status) => (
					<button
						key={status}
						type="button"
						className="toggle__option"
						aria-pressed={course.status === status}
						disabled={busy}
						onClick={() => {
							if (course.status !== status) {
								void change(status);
							}
						}}
					>
						{t(`admin.status.${status}`)}
					</button>
				))}
			</fieldset>
			<FormError message={message} />
		</div>
	);
}

function Outline({ course }: { course: CourseDetail }) {
	const { t } = useTranslation();
	const linkClass = ({ isActive }: { isActive: boolean }) =>
		isActive ? "outline__link outline__link--active" : "outline__link";
	const nestedClass = ({ isActive }: { isActive: boolean }) =>
		`${linkClass({ isActive })} outline__link--nested`;
	return (
		<nav className="outline" aria-label={t("admin.course.outline")}>
			<NavLink to="." end className={linkClass}>
				{t("admin.course.settings")}
			</NavLink>
			<ol>
				{course.sections.map((section, index) => (
					<li key={section.id}>
						<NavLink to={`sections/${section.id}`} end className={linkClass}>
							{t("admin.sections.name", {
								number: index + 1,
								title: section.title,
							})}
						</NavLink>
						<ol>
							{section.lessons.map((lesson, lessonIndex) => (
								<li key={lesson.id}>
									<NavLink to={`lessons/${lesson.id}`} className={nestedClass}>
										{t("admin.lessons.name", {
											number: lessonIndex + 1,
											title: lesson.title,
										})}
									</NavLink>
								</li>
							))}
							<li>
								<NavLink
									to={`sections/${section.id}/quiz`}
									className={nestedClass}
								>
									{t("admin.quizLink", { count: section.questionCount })}
								</NavLink>
							</li>
						</ol>
					</li>
				))}
			</ol>
		</nav>
	);
}

/** A course's editor: its status and outline beside the screen of the part being edited. */
export function CourseEditorPage() {
	const { t } = useTranslation();
	const { courseId = "" } = useParams();
	const load = useCallback(() => getCourse(courseId), [courseId]);
	const course = useResource(load, courseId);

	if (course.status === "loading") {
		return <Loading />;
	}
	if (course.status === "error") {
		return <ErrorState error={course.error} onRetry={course.reload} />;
	}
	const context: EditorContext = { course: course.data, reload: course.reload };
	return (
		<>
			<header className="editor-header">
				<Link
					to="/admin"
					className="icon-button"
					aria-label={t("admin.courses.back")}
				>
					<Icon name="back" size={22} />
				</Link>
				<div className="editor-header__title">
					<p className="muted">
						{t(`course.kind.${courseCategory(course.data)}`)}
					</p>
					<h1 className="page-title">{course.data.title}</h1>
				</div>
				<StatusToggle {...context} />
			</header>
			<div className="editor">
				<aside className="editor__outline card">
					<Outline course={course.data} />
				</aside>
				<main className="editor__pane">
					<Outlet context={context} />
				</main>
			</div>
		</>
	);
}
