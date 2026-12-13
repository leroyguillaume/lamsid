import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	ELEMENT_FIELDS,
	elementFields,
	elementRequest,
	type FieldSpec,
	hasProblems,
	validateElement,
} from "@/admin/forms";
import { useAction } from "@/admin/useAction";
import type { ElementKind, ElementRequest, LessonElement } from "@/api/types";
import { FormError, TextField } from "@/components/admin/Fields";

const LETTER_FORMS = new Set(["isolated", "initial", "medial", "final"]);

interface ElementFormProps {
	kind: ElementKind;
	element?: LessonElement;
	onSubmit: (request: ElementRequest) => Promise<unknown>;
	onCancel?: () => void;
}

/** The content of an element of one kind, as the contract shapes it. */
export function ElementForm({
	kind,
	element,
	onSubmit,
	onCancel,
}: ElementFormProps) {
	const { t } = useTranslation();
	const [fields, setFields] = useState(() => elementFields(element));
	const [checked, setChecked] = useState(false);
	const [saved, setSaved] = useState(false);
	const { busy, message, fieldProblems, run } = useAction();
	const problems = {
		...fieldProblems,
		...(checked ? validateElement(kind, fields) : {}),
	};
	const specs = ELEMENT_FIELDS[kind];

	const submit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		setChecked(true);
		if (hasProblems(validateElement(kind, fields))) {
			return;
		}
		const done = await run(async () => {
			await onSubmit(elementRequest(kind, fields));
			return true;
		});
		setSaved(done === true);
	};

	const field = (spec: FieldSpec) => (
		<TextField
			key={spec.name}
			label={t(`admin.elements.fields.${spec.label ?? spec.name}`)}
			value={fields[spec.name]}
			onChange={(value) => {
				setFields((current) => ({ ...current, [spec.name]: value }));
				setSaved(false);
			}}
			problem={problems[spec.name]}
			arabic={spec.arabic}
			multiline={spec.multiline}
			numeric={spec.range !== undefined}
		/>
	);

	const forms = specs.filter((spec) => LETTER_FORMS.has(spec.name));
	return (
		<form className="form" onSubmit={submit} noValidate>
			<div className={`element-fields element-fields--${kind}`}>
				{specs.filter((spec) => !LETTER_FORMS.has(spec.name)).map(field)}
			</div>
			{forms.length > 0 ? (
				<div className="letter-form-fields" dir="rtl">
					{forms.map(field)}
				</div>
			) : null}
			<FormError message={message} />
			<div className="form__actions">
				{saved ? (
					<span className="form__saved" role="status">
						{t("admin.saved")}
					</span>
				) : null}
				{onCancel ? (
					<button
						type="button"
						className="button button--ghost button--small"
						onClick={onCancel}
					>
						{t("admin.cancel")}
					</button>
				) : null}
				<button
					type="submit"
					className="button button--primary button--small"
					disabled={busy}
				>
					{t("admin.save")}
				</button>
			</div>
		</form>
	);
}
