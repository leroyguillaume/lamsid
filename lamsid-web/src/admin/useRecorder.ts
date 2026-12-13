import { useCallback, useEffect, useRef, useState } from "react";
import { logger } from "@/lib/logger";

export type RecorderFailure = "unsupported" | "denied" | "failed";

export type RecorderState =
	| { status: "idle" }
	| { status: "starting" }
	| { status: "recording"; seconds: number }
	| { status: "recorded"; take: Blob; seconds: number }
	| { status: "error"; reason: RecorderFailure };

export function canRecord(): boolean {
	return (
		typeof MediaRecorder !== "undefined" &&
		typeof navigator.mediaDevices?.getUserMedia === "function"
	);
}

/** The extension of a recording's file name, from its media type: `audio/webm;codecs=opus` → `webm`. */
export function recordingExtension(type: string): string {
	const subtype = type.split(";")[0]?.split("/")[1]?.trim();
	return subtype || "webm";
}

/** Records the microphone with `MediaRecorder`, one take at a time. */
export function useRecorder() {
	const [state, setState] = useState<RecorderState>({ status: "idle" });
	const recorder = useRef<MediaRecorder | undefined>(undefined);
	const stream = useRef<MediaStream | undefined>(undefined);
	const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);

	const release = useCallback(() => {
		clearInterval(timer.current);
		timer.current = undefined;
		for (const track of stream.current?.getTracks() ?? []) {
			track.stop();
		}
		stream.current = undefined;
	}, []);

	useEffect(
		() => () => {
			if (recorder.current?.state === "recording") {
				recorder.current.onstop = null;
				recorder.current.stop();
			}
			release();
		},
		[release],
	);

	const start = useCallback(async () => {
		if (!canRecord()) {
			setState({ status: "error", reason: "unsupported" });
			return;
		}
		setState({ status: "starting" });
		let media: MediaStream;
		try {
			media = await navigator.mediaDevices.getUserMedia({ audio: true });
		} catch (error) {
			logger.info("admin.microphone_refused", { reason: String(error) });
			setState({ status: "error", reason: "denied" });
			return;
		}
		stream.current = media;
		const chunks: Blob[] = [];
		const started = Date.now();
		const elapsed = () => Math.floor((Date.now() - started) / 1000);
		const next = new MediaRecorder(media);
		next.ondataavailable = (event) => {
			if (event.data.size > 0) {
				chunks.push(event.data);
			}
		};
		next.onstop = () => {
			const seconds = elapsed();
			release();
			const type = next.mimeType || chunks[0]?.type || "audio/webm";
			setState({
				status: "recorded",
				take: new Blob(chunks, { type }),
				seconds,
			});
		};
		next.onerror = (event) => {
			logger.warn("admin.recording_failed", { reason: String(event) });
			release();
			setState({ status: "error", reason: "failed" });
		};
		recorder.current = next;
		next.start();
		setState({ status: "recording", seconds: 0 });
		timer.current = setInterval(() => {
			setState({ status: "recording", seconds: elapsed() });
		}, 250);
	}, [release]);

	const stop = useCallback(() => {
		if (recorder.current?.state === "recording") {
			recorder.current.stop();
		}
	}, []);

	const reset = useCallback(() => {
		setState({ status: "idle" });
	}, []);

	return { state, start, stop, reset };
}
