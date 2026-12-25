import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import { orderCourses } from "@/admin/api";
import { useAction } from "@/admin/useAction";
import type { CourseStatus } from "@/api/types";
import { MoveButtons } from "@/components/admin/Controls";
import { FormError, RadioGroup } from "@/components/admin/Fields";
import { Icon } from "@/components/Icon";
import { ErrorState, Loading } from "@/components/Status";
import { fetchCourses } from "@/data/repository";
import { courseCategory } from "@/learning/category";
import { useResource } from "@/lib/useResource";

type StatusFilter = CourseStatus | "all";

function readStatus(value: string | null): StatusFilter {
	return value === "draft" || value === "published" ? value : "all";
}

/** Every course, drafts included, in the order learners see them. */
export function CourseListPage() {
	const { t } = useTranslation();
	const [params, setParams] = useSearchParams();
	const status = readStatus(params.get("status"));
	const courses = useResource(fetchCourses);
	const reorder = useAction();

	const all = courses.status === "ready" ? courses.data : [];
	const shown = all.filter((c) => status === "all" || c.status === status);

	const moveCourse = (index: number, offset: -1 | 1) => {
		const moved = shown[index];
		const neighbour = shown[index + offset];
		if (!moved || !neighbour) {
			return;
		}
		const ids = all.map((course) => course.id);
		const target = ids.indexOf(neighbour.id);
		void reorder.run(async () => {
			try {
				await orderCourses(
					ids
						.toSpliced(ids.indexOf(moved.id), 1)
						.toSpliced(target, 0, moved.id),
				);
			} finally {
				courses.reload();
			}
		});
	};

	return (
		<>
			<div className="toolbar">
				<RadioGroup
					legend={t("admin.courses.filter")}
					value={status}
					options={[
						{ value: "all", label: t("admin.courses.all") },
						{ value: "draft", label: t("admin.courses.drafts") },
						{ value: "published", label: t("admin.courses.published") },
					]}
					onChange={(value) =>
						setParams(value === "all" ? {} : { status: value })
					}
				/>
				<Link to="/admin/courses/new" className="button button--primary">
					<Icon name="plus" />
					{t("admin.courses.new")}
				</Link>
			</div>
			{courses.status === "loading" ? <Loading /> : null}
			{courses.status === "error" ? (
				<ErrorState error={courses.error} onRetry={courses.reload} />
			) : null}
			{courses.status === "ready" ? (
				<>
					{shown.length === 0 ? (
						<p className="empty">{t("admin.courses.empty")}</p>
					) : (
						<ol className="edit-list">
							{shown.map((course, index) => (
								<li key={course.id} className="edit-list__item">
									<Link
										to={`/admin/courses/${course.id}`}
										className="edit-list__label"
									>
										<p>{course.title}</p>
										<p className="edit-list__meta">
											{t(`course.kind.${courseCategory(course)}`)}
											<span
												className={
													course.status === "draft"
														? "chip chip--amber"
														: "chip chip--green"
												}
											>
												{t(`admin.status.${course.status}`)}
											</span>
										</p>
									</Link>
									<MoveButtons
										name={course.title}
										index={index}
										count={shown.length}
										disabled={reorder.busy}
										onMove={(offset) => moveCourse(index, offset)}
									/>
								</li>
							))}
						</ol>
					)}
					<FormError message={reorder.message} />
				</>
			) : null}
		</>
	);
}
