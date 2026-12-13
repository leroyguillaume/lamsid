import { useCallback, useEffect, useState } from "react";

export type Resource<T> =
	| { status: "loading" }
	| { status: "ready"; data: T }
	| { status: "error"; error: unknown };

/**
 * Runs `load` whenever it changes, and on `reload`, keeping the data already
 * shown until the new one arrives. A new `identity` (another course, another
 * lesson) shows the loading state instead. `load` must be stable
 * (`useCallback`), or every render loads again.
 */
export function useResource<T>(
	load: () => Promise<T>,
	identity = "",
): Resource<T> & { reload: () => void } {
	const [resource, setResource] = useState<Resource<T>>({ status: "loading" });
	const [token, setToken] = useState(0);

	// biome-ignore lint/correctness/useExhaustiveDependencies: only a new identity resets the state.
	useEffect(() => {
		setResource({ status: "loading" });
	}, [identity]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: `token` only asks for a reload.
	useEffect(() => {
		let cancelled = false;
		load().then(
			(data) => {
				if (!cancelled) {
					setResource({ status: "ready", data });
				}
			},
			(error: unknown) => {
				if (!cancelled) {
					setResource({ status: "error", error });
				}
			},
		);
		return () => {
			cancelled = true;
		};
	}, [load, token]);

	const reload = useCallback(() => setToken((t) => t + 1), []);
	return { ...resource, reload };
}
