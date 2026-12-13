import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiUrl } from "@/api/client";
import type { Audio } from "@/api/types";
import { Icon } from "@/components/Icon";
import { logger } from "@/lib/logger";
import { getAudioBlob } from "@/offline/packages";

/** The audio's downloaded copy when the device has one, the API's otherwise. */
function useAudioSource(audioId: string): string | undefined {
	const [source, setSource] = useState<string>();
	useEffect(() => {
		let objectUrl: string | undefined;
		let cancelled = false;
		getAudioBlob(audioId)
			.catch(() => undefined)
			.then((blob) => {
				if (cancelled) {
					return;
				}
				if (blob) {
					objectUrl = URL.createObjectURL(blob);
					setSource(objectUrl);
				} else {
					setSource(apiUrl(`/v1/audios/${audioId}`));
				}
			});
		return () => {
			cancelled = true;
			if (objectUrl) {
				URL.revokeObjectURL(objectUrl);
			}
		};
	}, [audioId]);
	return source;
}

/** One audio plays at a time: starting one pauses the other. */
let playing: HTMLAudioElement | undefined;

const WAVE = [
	6, 10, 16, 22, 14, 26, 18, 10, 20, 28, 16, 12, 22, 18, 8, 14, 24, 16, 10, 6,
];

function formatTime(seconds: number): string {
	const whole = Number.isFinite(seconds) ? Math.round(seconds) : 0;
	return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

interface AudioPlayerProps {
	audio: Audio;
	/** `bar`: button, wave and time; `button`: the button alone; `hero`: a large button. */
	variant?: "bar" | "button" | "hero";
	label?: string;
}

export function AudioPlayer({
	audio,
	variant = "bar",
	label,
}: AudioPlayerProps) {
	const { t } = useTranslation();
	const source = useAudioSource(audio.id);
	const element = useRef<HTMLAudioElement>(null);
	const [isPlaying, setPlaying] = useState(false);
	const [progress, setProgress] = useState(0);
	const [duration, setDuration] = useState(0);

	useEffect(() => {
		const current = element.current;
		return () => {
			current?.pause();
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
				audioId: audio.id,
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
					<span className="audio-bar__time">{formatTime(duration)}</span>
				</div>
			) : (
				button
			)}
		</>
	);
}
