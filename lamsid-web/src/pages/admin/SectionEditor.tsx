import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import {
	createLesson,
	deleteLesson,
	deleteSection,
	getSection,
	orderLessons,
	renameSection,
} from "@/admin/api";
import { move } from "@/admin/forms";
import { useAction } from "@/admin/useAction";
import { DeleteButton, MoveButtons } from "@/components/admin/Controls";
import { FormError } from "@/components/admin/Fields";
import { TitleForm } from "@/components/admin/TitleForm";
import { Icon } from "@/components/Icon";
import { ErrorState, Loading } from "@/components/Status";
import { useResource } from "@/lib/useResource";
import { useEditor } from "@/pages/admin/CourseEditorPage";

/** A section: its title, its lessons in order, and the way to its quiz. */
export function SectionEditor() {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const { course, reload: reloadCourse } = useEditor();
	const { sectionId = "" } = useParams();
	const load = useCallback(() => getSection(sectionId), [sectionId]);
	const section = useResource(load, sectionId);
	const reorder = useAction();

	if (section.status === "loading") {
		return <Loading />;
	}
	if (section.status === "error") {
		return <ErrorState error={section.error} onRetry={section.reload} />;
	}
	const { data } = section;
	const number = course.sections.findIndex((s) => s.id === data.id) + 1;
	const name = t("admin.sections.name", { number, title: data.title });
	const ids = data.lessons.map((lesson) => lesson.id);
	const changed = () => {
		section.reload();
		reloadCourse();
	};

	return (
		<>
			<div className="pane-heading">
				<Link to=".." className="icon-button" aria-label={t("common.back")}>
					<Icon name="back" size={22} />
				</Link>
				<h2 className="pane-heading__title">{name}</h2>
				<DeleteButton
					name={name}
					overrides={{ element_in_use: t("admin.sections.inUse") }}
					onDelete={async () => {
						await deleteSection(data.id);
						reloadCourse();
						navigate(`/admin/courses/${course.id}`);
					}}
				/>
			</div>
			<TitleForm
				key={data.id}
				label={t("admin.course.title")}
				submitLabel={t("admin.rename")}
				initial={data.title}
				onSubmit={async (title) => {
					await renameSection(data.id, title);
					changed();
				}}
			/>
			<section className="group">
				<h3 className="group__title">{t("admin.lessons.title")}</h3>
				{data.lessons.length === 0 ? (
					<p className="empty">{t("admin.lessons.empty")}</p>
				) : (
					<ol className="edit-list">
						{data.lessons.map((lesson, index) => {
							const lessonName = t("admin.lessons.name", {
								number: index + 1,
								title: lesson.title,
							});
							return (
								<li key={lesson.id} className="edit-list__item">
									<Link
										to={`/admin/courses/${course.id}/lessons/${lesson.id}`}
										className="edit-list__label"
									>
										{lessonName}
									</Link>
									<MoveButtons
										name={lessonName}
										index={index}
										count={ids.length}
										disabled={reorder.busy}
										onMove={(offset) =>
											void reorder.run(async () => {
												await orderLessons(data.id, move(ids, index, offset));
												changed();
											})
										}
									/>
									<DeleteButton
										name={lessonName}
										overrides={{ element_in_use: t("admin.lessons.inUse") }}
										onDelete={async () => {
											await deleteLesson(lesson.id);
											changed();
										}}
									/>
								</li>
							);
						})}
					</ol>
				)}
				<FormError message={reorder.message} />
				<TitleForm
					label={t("admin.lessons.add")}
					submitLabel={t("admin.add")}
					clearOnSubmit
					onSubmit={async (title) => {
						await createLesson(data.id, title);
						changed();
					}}
				/>
			</section>
			<Link
				to={`/admin/courses/${course.id}/sections/${data.id}/quiz`}
				className="row-link row-link--card card"
			>
				<Icon name="flag" tone="primary" />
				<span className="row-link__label">
					{t("admin.quizLink", { count: data.questions.length })}
				</span>
				<Icon name="chevron" tone="muted" />
			</Link>
		</>
	);
}
