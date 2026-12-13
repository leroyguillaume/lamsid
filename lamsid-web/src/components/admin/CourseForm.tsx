import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	type CourseDraft,
	courseDraft,
	hasProblems,
	validateCourse,
} from "@/admin/forms";
import { useAction } from "@/admin/useAction";
import type { Course } from "@/api/types";
import { FormError, RadioGroup, TextField } from "@/components/admin/Fields";

interface CourseFormProps {
	course?: Course;
	submitLabel: string;
	onSubmit: (draft: CourseDraft) => Promise<unknown>;
}

/** A course's title, description, kind and variant, to create it or to change them. */
export function CourseForm({ course, submitLabel, onSubmit }: CourseFormProps) {
	const { t } = useTranslation();
	const [draft, setDraft] = useState(() => courseDraft(course));
	const [checked, setChecked] = useState(false);
	const [saved, setSaved] = useState(false);
	const { busy, message, fieldProblems, run } = useAction({
		kind_not_allowed: t("admin.course.kindLocked"),
	});
	const problems = {
		...fieldProblems,
		...(checked ? validateCourse(draft) : {}),
	};

	const change = (patch: Partial<CourseDraft>) => {
		setDraft((current) => ({ ...current, ...patch }));
		setSaved(false);
	};

	const submit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		setChecked(true);
		if (hasProblems(validateCourse(draft))) {
			return;
		}
		const done = await run(async () => {
			await onSubmit(draft);
			return true;
		});
		setSaved(done === true);
	};

	return (
		<form className="form" onSubmit={submit} noValidate>
			<TextField
				label={t("admin.course.title")}
				value={draft.title}
				onChange={(title) => change({ title })}
				problem={problems.title}
			/>
			<TextField
				label={t("admin.course.description")}
				value={draft.description}
				onChange={(description) => change({ description })}
				problem={problems.description}
				multiline
			/>
			<RadioGroup
				legend={t("admin.course.kind")}
				value={draft.kind}
				options={[
					{ value: "arabic", label: t("admin.course.kinds.arabic") },
					{ value: "islam", label: t("admin.course.kinds.islam") },
				]}
				onChange={(kind) => change({ kind })}
			/>
			{draft.kind === "arabic" ? (
				<RadioGroup
					legend={t("admin.course.variant")}
					value={draft.variant}
					options={[
						{ value: "literary", label: t("admin.course.variants.literary") },
						{ value: "darija", label: t("admin.course.variants.darija") },
					]}
					onChange={(variant) => change({ variant })}
				/>
			) : null}
			<FormError message={message} />
			<div className="form__actions">
				{saved ? (
					<span className="form__saved" role="status">
						{t("admin.saved")}
					</span>
				) : null}
				<button
					type="submit"
					className="button button--primary"
					disabled={busy}
				>
					{submitLabel}
				</button>
			</div>
		</form>
	);
}
