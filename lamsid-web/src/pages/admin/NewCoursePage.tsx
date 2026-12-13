import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { createCourse } from "@/admin/api";
import { courseRequest } from "@/admin/forms";
import { CourseForm } from "@/components/admin/CourseForm";
import { Icon } from "@/components/Icon";

export function NewCoursePage() {
	const { t } = useTranslation();
	const navigate = useNavigate();
	return (
		<section className="group">
			<div className="pane-heading">
				<Link
					to="/admin"
					className="icon-button"
					aria-label={t("admin.courses.back")}
				>
					<Icon name="back" size={22} />
				</Link>
				<h2 className="pane-heading__title">{t("admin.courses.new")}</h2>
			</div>
			<CourseForm
				submitLabel={t("admin.course.create")}
				onSubmit={async (draft) => {
					const course = await createCourse(courseRequest(draft));
					navigate(`/admin/courses/${course.id}`);
				}}
			/>
		</section>
	);
}
