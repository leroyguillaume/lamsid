import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import { COURSES_PER_PAGE, listCourses } from "@/admin/api";
import type { CourseStatus } from "@/api/types";
import { RadioGroup } from "@/components/admin/Fields";
import { Pager } from "@/components/admin/Pager";
import { Icon } from "@/components/Icon";
import { ErrorState, Loading } from "@/components/Status";
import { courseCategory } from "@/learning/category";
import { useResource } from "@/lib/useResource";

type StatusFilter = CourseStatus | "all";

function readStatus(value: string | null): StatusFilter {
	return value === "draft" || value === "published" ? value : "all";
}

/** Every course, drafts included, in the order of their titles. */
export function CourseListPage() {
	const { t } = useTranslation();
	const [params, setParams] = useSearchParams();
	const status = readStatus(params.get("status"));
	const page = Math.max(1, Number(params.get("page")) || 1);
	const load = useCallback(
		() => listCourses(page, status === "all" ? undefined : status),
		[page, status],
	);
	const courses = useResource(load);

	const show = (next: { status?: StatusFilter; page?: number }) => {
		const nextStatus = next.status ?? status;
		const query = new URLSearchParams();
		if (nextStatus !== "all") {
			query.set("status", nextStatus);
		}
		if ((next.page ?? 1) > 1) {
			query.set("page", String(next.page));
		}
		setParams(query);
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
					onChange={(value) => show({ status: value })}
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
					{courses.data.items.length === 0 ? (
						<p className="empty">{t("admin.courses.empty")}</p>
					) : (
						<ul className="card-list">
							{courses.data.items.map((course) => (
								<li key={course.id}>
									<Link
										to={`/admin/courses/${course.id}`}
										className="course-card"
									>
										<div className="course-card__body">
											<p className="course-card__title">{course.title}</p>
											<p className="course-card__meta">
												{t(`course.kind.${courseCategory(course)}`)}
											</p>
										</div>
										<span
											className={
												course.status === "draft"
													? "chip chip--amber"
													: "chip chip--green"
											}
										>
											{t(`admin.status.${course.status}`)}
										</span>
									</Link>
								</li>
							))}
						</ul>
					)}
					<Pager
						page={courses.data.page}
						perPage={COURSES_PER_PAGE}
						total={courses.data.total}
						onPage={(next) => show({ page: next })}
					/>
				</>
			) : null}
		</>
	);
}
