import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiUrl } from "@/api/client";
import type { Audio } from "@/api/types";
import { Icon } from "@/components/Icon";
import { formatDuration } from "@/lib/format";
import { logger } from "@/lib/logger";
import { getAudioBlob } from "@/offline/packages";

/** The audio's downloaded copy when the device has one, its API URL otherwise. */
function useStoredAudio(
	audioId: string | undefined,
): Blob | string | undefined {
	const [stored, setStored] = useState<Blob | string>();
	useEffect(() => {
		if (audioId === undefined) {
			return;
		}
		let cancelled = false;
		getAudioBlob(audioId)
			.catch(() => undefined)
			.then((blob) => {
				if (!cancelled) {
					setStored(blob ?? apiUrl(`/v1/audios/${audioId}`));
				}
			});
		return () => {
			cancelled = true;
		};
	}, [audioId]);
	return stored;
}

/** An object URL for the blob, revoked once the blob changes or the player goes. */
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

/** One audio plays at a time: starting one pauses the other. */
let playing: HTMLAudioElement | undefined;

const WAVE = [
	6, 10, 16, 22, 14, 26, 18, 10, 20, 28, 16, 12, 22, 18, 8, 14, 24, 16, 10, 6,
];

type AudioPlayerProps = {
	/** `bar`: button, wave and time; `button`: the button alone; `hero`: a large button. */
	variant?: "bar" | "button" | "hero";
	label?: string;
} & (
	| { audio: Audio; blob?: never }
	/** A file not sent yet, such as a recording to listen to before it is uploaded. */
	| { blob: Blob; audio?: never }
);

export function AudioPlayer({
	audio,
	blob,
	variant = "bar",
	label,
}: AudioPlayerProps) {
	const { t } = useTranslation();
	const stored = useStoredAudio(audio?.id);
	const objectUrl = useObjectUrl(
		blob ?? (stored instanceof Blob ? stored : undefined),
	);
	const source = typeof stored === "string" ? stored : objectUrl;
	const element = useRef<HTMLAudioElement>(null);
	const [isPlaying, setPlaying] = useState(false);
	const [progress, setProgress] = useState(0);
	const [duration, setDuration] = useState(0);

	useEffect(() => {
		const current = element.current;
		return () => {
			if (!current) {
				return;
			}
			current.pause();
			// A removed element keeps its audio loaded until it is garbage
			// collected: 63 of them pile up over a 43-question quiz in WebKit.
			current.removeAttribute("src");
			current.load();
			if (playing === current) {
				playing = undefined;
			}
		};
	}, []);

	const toggle = () => {
		const current = element.current;
		if (!current) {
			return;
		}
		if (!current.paused) {
			current.pause();
			return;
		}
		if (playing && playing !== current) {
			playing.pause();
		}
		playing = current;
		current.play()?.catch((error: unknown) => {
			logger.warn("audio.play_failed", {
				audioId: audio?.id,
				reason: String(error),
			});
			setPlaying(false);
		});
	};

	const name = isPlaying ? t("common.pause") : (label ?? t("common.listen"));
	const button = (
		<button
			type="button"
			className={`play-button play-button--${variant}`}
			aria-label={name}
			onClick={toggle}
			disabled={!source}
		>
			<Icon
				name={isPlaying ? "pause" : "play"}
				size={variant === "hero" ? 40 : 22}
			/>
		</button>
	);
	const played = Math.round(WAVE.length * progress);

	return (
		<>
			{/* biome-ignore lint/a11y/useMediaCaption: the text the audio speaks is on screen beside it. */}
			<audio
				ref={element}
				src={source}
				preload="metadata"
				onPlay={() => setPlaying(true)}
				onPause={() => setPlaying(false)}
				onEnded={() => {
					setPlaying(false);
					setProgress(0);
				}}
				onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
				onTimeUpdate={(event) => {
					const { currentTime, duration: total } = event.currentTarget;
					setProgress(total > 0 ? currentTime / total : 0);
				}}
			/>
			{variant === "bar" ? (
				<div className="audio-bar">
					{button}
					<div className="audio-bar__wave" aria-hidden="true">
						{WAVE.map((height, index) => (
							<span
								// biome-ignore lint/suspicious/noArrayIndexKey: the wave is a fixed list of bars.
								key={index}
								className={
									index < played
										? "audio-bar__tick audio-bar__tick--played"
										: "audio-bar__tick"
								}
								style={{ height }}
							/>
						))}
					</div>
					<span className="audio-bar__time">{formatDuration(duration)}</span>
				</div>
			) : (
				button
			)}
		</>
	);
}
