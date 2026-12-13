import { setupServer } from "msw/node";
import { createFakeApi, type FakeApi, handlers } from "@/test/fakeApi";
import { authoringHandlers } from "@/test/fakeAuthoring";

export const server = setupServer();

let current: FakeApi = createFakeApi();

/** A new, empty fake API answering every request of the test. */
export function resetFakeApi(): FakeApi {
	current = createFakeApi();
	server.resetHandlers(...handlers(current), ...authoringHandlers(current));
	return current;
}

/** The fake API of the running test. */
export function fakeApi(): FakeApi {
	return current;
}
