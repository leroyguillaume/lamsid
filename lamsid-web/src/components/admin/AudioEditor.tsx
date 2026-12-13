import { type ChangeEvent, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { uploadAudio } from "@/admin/api";
import { audioFileProblem } from "@/admin/forms";
import { useAction } from "@/admin/useAction";
import { recordingExtension, useRecorder } from "@/admin/useRecorder";
import type { LessonElement } from "@/api/types";
import { AudioPlayer } from "@/components/AudioPlayer";
import { FormError } from "@/components/admin/Fields";
import { Icon } from "@/components/Icon";
import { formatDuration } from "@/lib/format";

type Source = "file" | "microphone";

interface Take {
	blob: Blob;
	fileName: string;
	/** What the admin reads: the file's name, or the recording's length. */
	label: string;
}

/** An object URL for the blob, revoked once the blob changes or the component goes. */
function useObjectUrl(blob: Blob | undefined): string | undefined {
	const [url, setUrl] = useState<string>();
	useEffect(() => {
		if (!blob) {
			setUrl(undefined);
			return;
		}
		const next = URL.createObjectURL(blob);
		setUrl(next);
		return () => URL.revokeObjectURL(next);
	}, [blob]);
	return url;
}

function Recorder({
	onTake,
	recorder,
}: {
	onTake: (take: Take | undefined) => void;
	recorder: ReturnType<typeof useRecorder>;
}) {
	const { t } = useTranslation();
	const { state, start, stop } = recorder;

	useEffect(() => {
		if (state.status === "recorded") {
			const duration = formatDuration(state.seconds);
			onTake({
				blob: state.take,
				fileName: `recording.${recordingExtension(state.take.type)}`,
				label: t("admin.audio.recordingName", { duration }),
			});
		} else {
			onTake(undefined);
		}
	}, [state, onTake, t]);

	if (state.status === "recording") {
		return (
			<div className="recorder recorder--live">
				<button
					type="button"
					className="recorder__stop"
					aria-label={t("admin.audio.stop")}
					onClick={stop}
				>
					<Icon name="stop" size={24} />
				</button>
				<div className="recorder__status">
					<span className="recorder__label">
						<span className="recorder__dot" aria-hidden="true" />
						{t("admin.audio.recording")}
					</span>
					<span className="recorder__time" role="timer">
						{formatDuration(state.seconds)}
					</span>
				</div>
			</div>
		);
	}
	if (state.status === "recorded") {
		return null;
	}
	return (
		<div className="recorder">
			<button
				type="button"
				className="button button--secondary"
				disabled={state.status === "starting"}
				onClick={() => void start()}
			>
				<Icon name="mic" />
				{t("admin.audio.record")}
			</button>
			{state.status === "error" ? (
				<p className="form__error" role="alert">
					{t(`admin.audio.${state.reason}`)}
				</p>
			) : null}
		</div>
	);
}

interface AudioEditorProps {
	element: LessonElement;
	onUploaded: () => void;
}

/** An element's audio: listen to it, then replace it with a file or a recording, heard before it is sent. */
export function AudioEditor({ element, onUploaded }: AudioEditorProps) {
	const { t } = useTranslation();
	const ids = { file: useId(), microphone: useId(), input: useId() };
	const [source, setSource] = useState<Source>("file");
	const [take, setTake] = useState<Take>();
	const [fileProblem, setFileProblem] = useState<string>();
	const [inputKey, setInputKey] = useState(0);
	const [sent, setSent] = useState(false);
	const recorder = useRecorder();
	const preview = useObjectUrl(take?.blob);
	const { busy, message, run, clear } = useAction();

	const discard = () => {
		setTake(undefined);
		setFileProblem(undefined);
		setInputKey((key) => key + 1);
		recorder.reset();
		clear();
	};

	const choose = (next: Source) => {
		if (next !== source) {
			discard();
			setSource(next);
		}
	};

	const pick = (event: ChangeEvent<HTMLInputElement>) => {
		const file = event.target.files?.[0];
		setSent(false);
		clear();
		if (!file) {
			setTake(undefined);
			return;
		}
		const problem = audioFileProblem(file);
		setFileProblem(problem ? t(`problems.${problem}`) : undefined);
		setTake(
			problem
				? undefined
				: { blob: file, fileName: file.name, label: file.name },
		);
	};

	const send = async () => {
		if (!take) {
			return;
		}
		const audio = await run(() =>
			uploadAudio(element.id, take.blob, take.fileName),
		);
		if (audio) {
			discard();
			setSent(true);
			onUploaded();
		}
	};

	return (
		<div className="audio-editor">
			<p className="audio-editor__title">{t("admin.audio.title")}</p>
			{element.audio ? (
				<AudioPlayer audio={element.audio} label={t("admin.audio.current")} />
			) : (
				<p className="muted">{t("admin.audio.none")}</p>
			)}
			{sent ? (
				<p className="form__saved" role="status">
					{t("admin.audio.sent")}
				</p>
			) : null}
			<div
				className="tabs tabs--inline"
				role="tablist"
				aria-label={t("admin.audio.source")}
			>
				{(["file", "microphone"] as const).map((tab) => (
					<button
						key={tab}
						type="button"
						role="tab"
						id={ids[tab]}
						aria-selected={source === tab}
						className={
							source === tab ? "tabs__link tabs__link--active" : "tabs__link"
						}
						onClick={() => choose(tab)}
					>
						<Icon name={tab === "file" ? "upload" : "mic"} size={18} />
						{t(`admin.audio.${tab}`)}
					</button>
				))}
			</div>
			<div
				role="tabpanel"
				aria-labelledby={ids[source]}
				className="audio-editor__panel"
			>
				{source === "file" ? (
					<div className="field">
						<label htmlFor={ids.input}>{t("admin.audio.pick")}</label>
						<input
							key={inputKey}
							id={ids.input}
							type="file"
							accept="audio/*"
							onChange={pick}
						/>
						<FormError message={fileProblem} />
					</div>
				) : (
					<Recorder onTake={setTake} recorder={recorder} />
				)}
				{take && preview ? (
					<div className="take">
						<p className="take__name">
							{t("admin.audio.take", { name: take.label })}
						</p>
						<AudioPlayer src={preview} label={t("admin.audio.listen")} />
						<div className="form__actions">
							<button
								type="button"
								className="button button--ghost button--small"
								onClick={discard}
							>
								<Icon name="redo" />
								{t("admin.audio.redo")}
							</button>
							<button
								type="button"
								className="button button--primary button--small"
								disabled={busy}
								onClick={() => void send()}
							>
								{t("admin.audio.send")}
							</button>
						</div>
					</div>
				) : null}
				<FormError message={message} />
			</div>
		</div>
	);
}
