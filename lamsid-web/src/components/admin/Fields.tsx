import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { FieldProblem } from "@/admin/forms";
import { problemText } from "@/admin/problems";

interface TextFieldProps {
	label: string;
	value: string;
	onChange: (value: string) => void;
	problem?: FieldProblem | undefined;
	multiline?: boolean | undefined;
	/** Arabic text: typed right to left, in the Arabic typeface. */
	arabic?: boolean | undefined;
	numeric?: boolean | undefined;
	className?: string;
}

export function TextField({
	label,
	value,
	onChange,
	problem,
	multiline = false,
	arabic = false,
	numeric = false,
	className,
}: TextFieldProps) {
	const { t } = useTranslation();
	const id = useId();
	const errorId = useId();
	const shared = {
		id,
		value,
		"aria-invalid": problem ? true : undefined,
		"aria-describedby": problem ? errorId : undefined,
		...(arabic
			? { lang: "ar", dir: "rtl", className: "input--arabic" }
			: { dir: "auto" }),
	};
	return (
		<div className={className ? `field ${className}` : "field"}>
			<label htmlFor={id}>{label}</label>
			{multiline ? (
				<textarea
					{...shared}
					rows={3}
					onChange={(event) => onChange(event.target.value)}
				/>
			) : (
				<input
					{...shared}
					type="text"
					inputMode={numeric ? "numeric" : undefined}
					onChange={(event) => onChange(event.target.value)}
				/>
			)}
			{problem ? (
				<span id={errorId} className="field__error">
					{problemText(t, problem)}
				</span>
			) : null}
		</div>
	);
}

interface RadioGroupProps<V extends string> {
	legend: string;
	value: V;
	options: readonly { value: V; label: string }[];
	onChange: (value: V) => void;
}

/** A choice among a few options, laid out as a segmented control. */
export function RadioGroup<V extends string>({
	legend,
	value,
	options,
	onChange,
}: RadioGroupProps<V>) {
	const name = useId();
	return (
		<fieldset className="segmented">
			<legend className="segmented__legend">{legend}</legend>
			<div className="segmented__options">
				{options.map((option) => (
					<label key={option.value} className="segmented__option">
						<input
							type="radio"
							name={name}
							value={option.value}
							checked={option.value === value}
							onChange={() => onChange(option.value)}
						/>
						<span>{option.label}</span>
					</label>
				))}
			</div>
		</fieldset>
	);
}

export function FormError({ message }: { message: string | undefined }) {
	return message ? (
		<p className="form__error" role="alert">
			{message}
		</p>
	) : null;
}
