import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AudioPlayer } from "@/components/AudioPlayer";

describe("audio player", () => {
	it("plays a blob it is given from an object URL it revokes once gone", () => {
		const blob = new Blob(["take"], { type: "audio/webm" });
		const create = vi
			.spyOn(URL, "createObjectURL")
			.mockReturnValue("blob:take");
		const revoke = vi.spyOn(URL, "revokeObjectURL");

		const { container, unmount } = render(<AudioPlayer blob={blob} />);

		expect(create).toHaveBeenCalledWith(blob);
		expect(container.querySelector("audio")).toHaveAttribute(
			"src",
			"blob:take",
		);
		unmount();
		expect(revoke).toHaveBeenCalledWith("blob:take");
	});

	it("unloads its audio once gone", () => {
		const load = vi.spyOn(HTMLMediaElement.prototype, "load");
		vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:take");
		const { container, unmount } = render(
			<AudioPlayer blob={new Blob(["take"], { type: "audio/webm" })} />,
		);
		const element = container.querySelector("audio");

		unmount();

		expect(element).not.toHaveAttribute("src");
		expect(load.mock.contexts).toContain(element);
	});
});
