import "@testing-library/jest-dom/vitest";
import "fake-indexeddb/auto";
import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, vi } from "vitest";
import "@/i18n";
import { clearLocalData } from "@/offline/db";
import { resetFakeApi, server } from "@/test/server";

beforeAll(() => {
	server.listen({ onUnhandledFrame: "error" });
	// jsdom makes no object URLs.
	URL.createObjectURL = () => "blob:lamsid-test";
	URL.revokeObjectURL = () => {};
});

beforeEach(() => {
	resetFakeApi();
	// jsdom plays no media.
	vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (
		this: HTMLMediaElement,
	) {
		this.dispatchEvent(new Event("play"));
		return Promise.resolve();
	});
	vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (
		this: HTMLMediaElement,
	) {
		this.dispatchEvent(new Event("pause"));
	});
	vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
});

afterEach(async () => {
	cleanup();
	vi.restoreAllMocks();
	localStorage.clear();
	await clearLocalData();
});

afterAll(() => {
	server.close();
});
