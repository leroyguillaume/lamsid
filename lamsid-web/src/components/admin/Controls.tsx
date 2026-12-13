import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAction } from "@/admin/useAction";
import type { ProblemCode } from "@/api/types";
import { FormError } from "@/components/admin/Fields";
import { Icon } from "@/components/Icon";

interface MoveButtonsProps {
	/** What moves, for the buttons' accessible names. */
	name: string;
	index: number;
	count: number;
	disabled?: boolean;
	onMove: (offset: -1 | 1) => void;
}

export function MoveButtons({
	name,
	index,
	count,
	disabled = false,
	onMove,
}: MoveButtonsProps) {
	const { t } = useTranslation();
	return (
		<>
			<button
				type="button"
				className="icon-button"
				aria-label={t("admin.moveUp", { name })}
				disabled={disabled || index === 0}
				onClick={() => onMove(-1)}
			>
				<Icon name="up" />
			</button>
			<button
				type="button"
				className="icon-button"
				aria-label={t("admin.moveDown", { name })}
				disabled={disabled || index === count - 1}
				onClick={() => onMove(1)}
			>
				<Icon name="down" />
			</button>
		</>
	);
}

interface DeleteButtonProps {
	name: string;
	onDelete: () => Promise<unknown>;
	overrides?: Partial<Record<ProblemCode, string>>;
}

/** A delete that asks once more, in place, before it runs. */
export function DeleteButton({ name, onDelete, overrides }: DeleteButtonProps) {
	const { t } = useTranslation();
	const [confirming, setConfirming] = useState(false);
	const { busy, message, run, clear } = useAction(overrides);

	if (!confirming) {
		return (
			<button
				type="button"
				className="icon-button"
				aria-label={t("admin.delete", { name })}
				onClick={() => setConfirming(true)}
			>
				<Icon name="trash" />
			</button>
		);
	}
	return (
		<div className="confirm-inline" role="alertdialog" aria-label={name}>
			<p>{t("admin.confirmDelete", { name })}</p>
			<div className="confirm__actions">
				<button
					type="button"
					className="button button--ghost button--small"
					onClick={() => {
						clear();
						setConfirming(false);
					}}
				>
					{t("admin.cancel")}
				</button>
				<button
					type="button"
					className="button button--danger button--small"
					disabled={busy}
					onClick={() => void run(onDelete)}
				>
					{t("admin.confirm")}
				</button>
			</div>
			<FormError message={message} />
		</div>
	);
}
