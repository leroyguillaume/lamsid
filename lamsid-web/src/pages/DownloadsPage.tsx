import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import type { Course } from "@/api/types";
import { OfflineControl } from "@/components/OfflineControl";
import { TopBar } from "@/components/TopBar";
import { loadEnrollments } from "@/data/repository";
import { useResource } from "@/lib/useResource";
import { useOffline } from "@/offline/OfflineProvider";

/** The current version of each enrolled course, to tell an outdated download; empty offline. */
function useEnrolledCourses(): Course[] {
	const enrollments = useResource(useCallback(() => loadEnrollments(), []));
	return enrollments.status === "ready"
		? enrollments.data.map((e) => e.course)
		: [];
}

export function DownloadsPage() {
	const { t } = useTranslation();
	const { packages, downloads } = useOffline();
	const enrolled = useEnrolledCourses();
	const current = new Map(enrolled.map((c) => [c.id, c]));
	const storedCourses = [...packages.values()].map(
		(stored) => current.get(stored.courseId) ?? stored.package.course,
	);
	const others = enrolled.filter((c) => !packages.has(c.id));
	const courses = [...storedCourses, ...others].sort(
		(a, b) => Number(downloads.has(b.id)) - Number(downloads.has(a.id)),
	);

	return (
		<>
			<TopBar
				to="/profile"
				label={t("common.back")}
				title={t("downloads.title")}
			/>
			<main className="page">
				{courses.length === 0 ? (
					<p className="empty">{t("downloads.empty")}</p>
				) : null}
				<ul className="card-list">
					{courses.map((course) => (
						<li key={course.id} className="card download-row">
							<h2 className="download-row__title">{course.title}</h2>
							<OfflineControl course={course} layout="compact" />
						</li>
					))}
				</ul>
				<p className="muted note">{t("downloads.note")}</p>
			</main>
		</>
	);
}
