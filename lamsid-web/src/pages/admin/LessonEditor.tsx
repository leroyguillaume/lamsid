import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import {
	createElement,
	deleteElement,
	getLesson,
	orderElements,
	renameLesson,
	updateElement,
} from "@/admin/api";
import { ALLOWED_KINDS, move } from "@/admin/forms";
import { useAction } from "@/admin/useAction";
import type { ElementKind, LessonElement } from "@/api/types";
import { AudioEditor } from "@/components/admin/AudioEditor";
import { DeleteButton, MoveButtons } from "@/components/admin/Controls";
import { ElementForm } from "@/components/admin/ElementForm";
import { ElementSummary } from "@/components/admin/ElementSummary";
import { FormError } from "@/components/admin/Fields";
import { TitleForm } from "@/components/admin/TitleForm";
import { Icon } from "@/components/Icon";
import { ErrorState, Loading } from "@/components/Status";
import { useResource } from "@/lib/useResource";
import { useEditor } from "@/pages/admin/CourseEditorPage";

interface ElementCardProps {
	element: LessonElement;
	index: number;
	count: number;
	open: boolean;
	reordering: boolean;
	onToggle: () => void;
	onMove: (offset: -1 | 1) => void;
	onChanged: () => void;
}

function ElementCard({
	element,
	index,
	count,
	open,
	reordering,
	onToggle,
	onMove,
	onChanged,
}: ElementCardProps) {
	const { t } = useTranslation();
	const name = t("admin.elements.name", { number: index + 1 });
	return (
		<li className="card element-card">
			<div className="element-card__head">
				<span className="chip chip--green">
					{t(`admin.elements.kinds.${element.kind}`)}
				</span>
				<span className="element-card__summary">
					<ElementSummary element={element} />
				</span>
				{element.kind === "text" ? null : (
					<span
						className={
							element.audio
								? "chip chip--green element-card__audio"
								: "chip chip--amber element-card__audio"
						}
					>
						{element.audio
							? t("admin.elements.withAudio")
							: t("admin.elements.withoutAudio")}
					</span>
				)}
				<div className="element-card__actions">
					<MoveButtons
						name={name}
						index={index}
						count={count}
						disabled={reordering}
						onMove={onMove}
					/>
					<button
						type="button"
						className="icon-button"
						aria-label={`${t(open ? "admin.close" : "admin.edit")} : ${name}`}
						aria-expanded={open}
						onClick={onToggle}
					>
						<Icon name={open ? "close" : "edit"} />
					</button>
					<DeleteButton
						name={name}
						onDelete={async () => {
							await deleteElement(element.id);
							onChanged();
						}}
					/>
				</div>
			</div>
			{open ? (
				<div className="element-card__body">
					<ElementForm
						kind={element.kind}
						element={element}
						onSubmit={async (request) => {
							await updateElement(element.id, request);
							onChanged();
						}}
					/>
					{element.kind === "text" ? null : (
						<AudioEditor element={element} onUploaded={onChanged} />
					)}
				</div>
			) : null}
		</li>
	);
}

/** A lesson: its title and its elements, in order, each with its audio. */
export function LessonEditor() {
	const { t } = useTranslation();
	const { course, reload: reloadCourse } = useEditor();
	const { lessonId = "" } = useParams();
	const load = useCallback(() => getLesson(lessonId), [lessonId]);
	const lesson = useResource(load, lessonId);
	const [openId, setOpenId] = useState<string>();
	const [adding, setAdding] = useState<ElementKind>();
	const reorder = useAction();

	if (lesson.status === "loading") {
		return <Loading />;
	}
	if (lesson.status === "error") {
		return <ErrorState error={lesson.error} onRetry={lesson.reload} />;
	}
	const { data } = lesson;
	const sectionIndex = course.sections.findIndex(
		(s) => s.id === data.sectionId,
	);
	const lessonNumber =
		(course.sections[sectionIndex]?.lessons.findIndex(
			(l) => l.id === data.id,
		) ?? -1) + 1;
	const ids = data.elements.map((element) => element.id);

	return (
		<>
			<div className="pane-heading">
				<Link
					to={`/admin/courses/${course.id}/sections/${data.sectionId}`}
					className="icon-button"
					aria-label={t("common.back")}
				>
					<Icon name="back" size={22} />
				</Link>
				<div>
					<p className="muted">
						{t("admin.sections.name", {
							number: sectionIndex + 1,
							title: course.sections[sectionIndex]?.title ?? "",
						})}
					</p>
					<h2 className="pane-heading__title">
						{t("admin.lessons.name", {
							number: lessonNumber,
							title: data.title,
						})}
					</h2>
				</div>
			</div>
			<TitleForm
				key={data.id}
				label={t("admin.course.title")}
				submitLabel={t("admin.rename")}
				initial={data.title}
				onSubmit={async (title) => {
					await renameLesson(data.id, title);
					lesson.reload();
					reloadCourse();
				}}
			/>
			<section className="group">
				<h3 className="group__title">{t("admin.elements.title")}</h3>
				{data.elements.length === 0 && !adding ? (
					<p className="empty">{t("admin.elements.empty")}</p>
				) : null}
				<ol className="card-list">
					{data.elements.map((element, index) => (
						<ElementCard
							key={element.id}
							element={element}
							index={index}
							count={ids.length}
							open={openId === element.id}
							reordering={reorder.busy}
							onToggle={() =>
								setOpenId((current) =>
									current === element.id ? undefined : element.id,
								)
							}
							onMove={(offset) =>
								void reorder.run(async () => {
									await orderElements(data.id, move(ids, index, offset));
									lesson.reload();
								})
							}
							onChanged={lesson.reload}
						/>
					))}
				</ol>
				<FormError message={reorder.message} />
				{adding ? (
					<div className="card element-card">
						<div className="element-card__head">
							<span className="chip chip--green">
								{t(`admin.elements.kinds.${adding}`)}
							</span>
						</div>
						<ElementForm
							key={adding}
							kind={adding}
							onCancel={() => setAdding(undefined)}
							onSubmit={async (request) => {
								const created = await createElement(data.id, request);
								setAdding(undefined);
								setOpenId(created.id);
								lesson.reload();
							}}
						/>
					</div>
				) : null}
				<fieldset className="add-bar">
					<legend className="visually-hidden">{t("admin.elements.add")}</legend>
					{ALLOWED_KINDS[course.kind].map((kind) => (
						<button
							key={kind}
							type="button"
							className="button button--secondary"
							onClick={() => setAdding(kind)}
						>
							<Icon name="plus" />
							{t(`admin.elements.kinds.${kind}`)}
						</button>
					))}
				</fieldset>
			</section>
		</>
	);
}
