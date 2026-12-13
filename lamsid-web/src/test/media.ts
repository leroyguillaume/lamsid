import { vi } from "vitest";

/** A `MediaRecorder` that records one short take of `audio/webm` when stopped. */
export class FakeMediaRecorder {
	readonly mimeType = "audio/webm;codecs=opus";
	state: "inactive" | "recording" = "inactive";
	ondataavailable: ((event: { data: Blob }) => void) | null = null;
	onstop: (() => void) | null = null;
	onerror: ((event: Event) => void) | null = null;

	start(): void {
		this.state = "recording";
	}

	stop(): void {
		this.state = "inactive";
		this.ondataavailable?.({
			data: new Blob(["take"], { type: this.mimeType }),
		});
		this.onstop?.();
	}
}

/**
 * Gives jsdom, which has neither, a microphone and a `MediaRecorder`;
 * `allow: false` refuses the microphone as a user denying it would.
 */
export function installMicrophone({ allow = true } = {}) {
	const track = { stop: vi.fn() };
	const getUserMedia = vi.fn(async () => {
		if (!allow) {
			throw new DOMException("Permission denied", "NotAllowedError");
		}
		return { getTracks: () => [track] };
	});
	vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
	Object.defineProperty(navigator, "mediaDevices", {
		configurable: true,
		value: { getUserMedia },
	});
	return { track, getUserMedia };
}

export function removeMicrophone(): void {
	vi.unstubAllGlobals();
	Reflect.deleteProperty(navigator, "mediaDevices");
}
