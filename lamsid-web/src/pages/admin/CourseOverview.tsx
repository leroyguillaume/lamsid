import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import {
	createSection,
	deleteSection,
	orderSections,
	updateCourse,
} from "@/admin/api";
import { courseRequest, move } from "@/admin/forms";
import { useAction } from "@/admin/useAction";
import { DeleteButton, MoveButtons } from "@/components/admin/Controls";
import { CourseForm } from "@/components/admin/CourseForm";
import { FormError } from "@/components/admin/Fields";
import { TitleForm } from "@/components/admin/TitleForm";
import { useEditor } from "@/pages/admin/CourseEditorPage";

/** A course's information, and its sections in order. */
export function CourseOverview() {
	const { t } = useTranslation();
	const { course, reload } = useEditor();
	const reorder = useAction();
	const ids = course.sections.map((section) => section.id);

	return (
		<>
			<section className="group">
				<h2 className="pane-heading__title">{t("admin.course.settings")}</h2>
				<CourseForm
					key={course.id}
					course={course}
					submitLabel={t("admin.save")}
					onSubmit={async (draft) => {
						await updateCourse(course.id, {
							...courseRequest(draft),
							status: course.status,
						});
						reload();
					}}
				/>
			</section>
			<section className="group">
				<h2 className="pane-heading__title">{t("admin.sections.title")}</h2>
				{course.sections.length === 0 ? (
					<p className="empty">{t("admin.sections.empty")}</p>
				) : (
					<ol className="edit-list">
						{course.sections.map((section, index) => {
							const name = t("admin.sections.name", {
								number: index + 1,
								title: section.title,
							});
							return (
								<li key={section.id} className="edit-list__item">
									<Link
										to={`sections/${section.id}`}
										className="edit-list__label"
									>
										{name}
									</Link>
									<MoveButtons
										name={name}
										index={index}
										count={ids.length}
										disabled={reorder.busy}
										onMove={(offset) =>
											void reorder.run(async () => {
												await orderSections(
													course.id,
													move(ids, index, offset),
												);
												reload();
											})
										}
									/>
									<DeleteButton
										name={name}
										overrides={{ element_in_use: t("admin.sections.inUse") }}
										onDelete={async () => {
											await deleteSection(section.id);
											reload();
										}}
									/>
								</li>
							);
						})}
					</ol>
				)}
				<FormError message={reorder.message} />
				<TitleForm
					label={t("admin.sections.add")}
					submitLabel={t("admin.add")}
					clearOnSubmit
					onSubmit={async (title) => {
						await createSection(course.id, title);
						reload();
					}}
				/>
			</section>
		</>
	);
}
