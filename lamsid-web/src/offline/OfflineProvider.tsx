import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { fetchCourses } from "@/data/repository";
import type { PendingAttempt } from "@/learning/progress";
import { logger } from "@/lib/logger";
import { useOnline } from "@/lib/useOnline";
import {
	enqueueAttempt,
	flushAttempts,
	pendingAttempts,
} from "@/offline/attempts";
import type { StoredPackage } from "@/offline/db";
import {
	downloadCourse,
	listPackages,
	removeCourse,
	removeCoursesNotIn,
} from "@/offline/packages";

export interface DownloadState {
	done: number;
	total: number;
}

interface OfflineContextValue {
	online: boolean;
	pendingCount: number;
	/** Grows each time queued attempts reach the server: views that show progress reload on it. */
	syncCount: number;
	packages: ReadonlyMap<string, StoredPackage>;
	downloads: ReadonlyMap<string, DownloadState>;
	failedDownloads: ReadonlySet<string>;
	/** Queues an attempt and tries to send it; resolves to whether the server has it. */
	submitAttempt: (pending: PendingAttempt) => Promise<boolean>;
	download: (courseId: string) => Promise<void>;
	cancelDownload: (courseId: string) => void;
	remove: (courseId: string) => Promise<void>;
}

const OfflineContext = createContext<OfflineContextValue | undefined>(
	undefined,
);

export function OfflineProvider({ children }: { children: ReactNode }) {
	const online = useOnline();
	const [pendingCount, setPendingCount] = useState(0);
	const [syncCount, setSyncCount] = useState(0);
	const [packages, setPackages] = useState<ReadonlyMap<string, StoredPackage>>(
		new Map(),
	);
	const [downloads, setDownloads] = useState<
		ReadonlyMap<string, DownloadState>
	>(new Map());
	const [failedDownloads, setFailedDownloads] = useState<ReadonlySet<string>>(
		new Set(),
	);
	const controllers = useRef(new Map<string, AbortController>());

	const refreshPending = useCallback(async () => {
		setPendingCount((await pendingAttempts()).length);
	}, []);

	const refreshPackages = useCallback(async () => {
		const stored = await listPackages();
		setPackages(new Map(stored.map((p) => [p.courseId, p])));
	}, []);

	const sync = useCallback(async () => {
		try {
			const sent = await flushAttempts();
			if (sent > 0) {
				logger.info("attempts.synced", { sent });
				setSyncCount((n) => n + 1);
			}
		} catch (error) {
			logger.info("attempts.sync_deferred", { reason: String(error) });
		}
		await refreshPending();
	}, [refreshPending]);

	const removeDeletedCourses = useCallback(async () => {
		if ((await listPackages()).length === 0) {
			return;
		}
		try {
			const visible = new Set((await fetchCourses()).map((c) => c.id));
			const removed = await removeCoursesNotIn(visible);
			if (removed.length > 0) {
				logger.info("offline.deleted_courses_removed", { removed });
				await refreshPackages();
			}
		} catch (error) {
			logger.info("offline.deleted_courses_check_deferred", {
				reason: String(error),
			});
		}
	}, [refreshPackages]);

	useEffect(() => {
		void refreshPackages();
	}, [refreshPackages]);

	useEffect(() => {
		if (online) {
			void sync();
			void removeDeletedCourses();
		} else {
			void refreshPending();
		}
	}, [online, sync, refreshPending, removeDeletedCourses]);

	const submitAttempt = useCallback(
		async (pending: PendingAttempt) => {
			await enqueueAttempt(pending);
			await sync();
			return !(await pendingAttempts()).some(
				({ attempt }) => attempt.id === pending.attempt.id,
			);
		},
		[sync],
	);

	const setDownload = useCallback(
		(courseId: string, state: DownloadState | undefined) => {
			setDownloads((current) => {
				const next = new Map(current);
				if (state) {
					next.set(courseId, state);
				} else {
					next.delete(courseId);
				}
				return next;
			});
		},
		[],
	);

	const download = useCallback(
		async (courseId: string) => {
			const controller = new AbortController();
			controllers.current.set(courseId, controller);
			setFailedDownloads(
				(current) => new Set([...current].filter((id) => id !== courseId)),
			);
			setDownload(courseId, { done: 0, total: 0 });
			try {
				await downloadCourse(
					courseId,
					(done, total) => setDownload(courseId, { done, total }),
					controller.signal,
				);
			} catch (error) {
				if (!controller.signal.aborted) {
					logger.warn("offline.download_failed", {
						courseId,
						reason: String(error),
					});
					setFailedDownloads((current) => new Set([...current, courseId]));
				}
			} finally {
				controllers.current.delete(courseId);
				setDownload(courseId, undefined);
				await refreshPackages();
			}
		},
		[refreshPackages, setDownload],
	);

	const cancelDownload = useCallback((courseId: string) => {
		controllers.current.get(courseId)?.abort();
	}, []);

	const remove = useCallback(
		async (courseId: string) => {
			await removeCourse(courseId);
			await refreshPackages();
		},
		[refreshPackages],
	);

	const value = useMemo(
		() => ({
			online,
			pendingCount,
			syncCount,
			packages,
			downloads,
			failedDownloads,
			submitAttempt,
			download,
			cancelDownload,
			remove,
		}),
		[
			online,
			pendingCount,
			syncCount,
			packages,
			downloads,
			failedDownloads,
			submitAttempt,
			download,
			cancelDownload,
			remove,
		],
	);
	return (
		<OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>
	);
}

export function useOffline(): OfflineContextValue {
	const value = useContext(OfflineContext);
	if (!value) {
		throw new Error("useOffline outside OfflineProvider");
	}
	return value;
}
