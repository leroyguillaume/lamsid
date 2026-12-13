import { type FormEvent, useState } from "react";
import { validateTitle } from "@/admin/forms";
import { useAction } from "@/admin/useAction";
import { FormError, TextField } from "@/components/admin/Fields";

interface TitleFormProps {
	label: string;
	submitLabel: string;
	initial?: string;
	/** Empties the field once the title is sent, to add another. */
	clearOnSubmit?: boolean;
	onSubmit: (title: string) => Promise<unknown>;
}

/** The one field of a section or a lesson: to add one, or to rename it. */
export function TitleForm({
	label,
	submitLabel,
	initial = "",
	clearOnSubmit = false,
	onSubmit,
}: TitleFormProps) {
	const [title, setTitle] = useState(initial);
	const [checked, setChecked] = useState(false);
	const { busy, message, fieldProblems, run } = useAction();
	const problems = checked ? validateTitle(title) : {};

	const submit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		setChecked(true);
		if (validateTitle(title).title) {
			return;
		}
		const done = await run(async () => {
			await onSubmit(title.trim());
			return true;
		});
		if (done && clearOnSubmit) {
			setTitle("");
			setChecked(false);
		}
	};

	return (
		<form className="inline-form" onSubmit={submit} noValidate>
			<TextField
				label={label}
				value={title}
				onChange={setTitle}
				problem={problems.title ?? fieldProblems.title}
				className="inline-form__field"
			/>
			<button
				type="submit"
				className="button button--secondary button--small"
				disabled={busy}
			>
				{submitLabel}
			</button>
			<FormError message={message} />
		</form>
	);
}
