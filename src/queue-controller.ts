/**
 * Queue controller for the PlanQueue prompt queue (OMP-coupled).
 *
 * The note IS the queue (lines read top-to-bottom; each task line carries its
 * state as a checkbox marker):
 * - the queue-step key sends the next `- [ ]` task (marking it `- [>]`), or deletes a `---` barrier.
 * - the toggle-auto key toggles auto-run (primes immediately when already idle).
 * - on each settled turn the in-flight `- [>]` task is marked done (`- [x]`); in
 *   auto-run the next task is then fed, until the queue drains or hits a `---` barrier.
 *
 * Pure queue parsing lives in `./queue`; this module owns the OMP wiring.
 */

import {
	completeInflight,
	findHead,
	humanizeKey,
	isQueueSpent,
	markInflight,
	removeBarrier,
	type ShortcutConfig,
} from "@aryrabelo/planqueue-core";
import type {
	ExtensionAPI,
	ExtensionContext,
	KeyId,
} from "@oh-my-pi/pi-coding-agent";

/** Best-effort herdr HITL ping (no-op outside herdr); a missing/older herdr must never break the session. */
async function pingHerdr(pi: ExtensionAPI, label: string): Promise<void> {
	if (process.env.HERDR_ENV !== "1") return;
	try {
		await pi.exec(
			"herdr",
			[
				"notification",
				"show",
				"Queue paused - your turn",
				"--body",
				label,
				"--sound",
				"request",
			],
			{ timeout: 2000 },
		);
	} catch {
		// Best-effort: a missing/older herdr must never break the session.
	}
}

/** Dependencies the queue controller needs from the extension factory. */
export interface QueueDeps {
	pi: ExtensionAPI;
	/** Current note text. */
	content: () => string;
	/** Persist a new note body (debounced save + history + widget refresh). */
	persist: (ctx: ExtensionContext, next: string) => Promise<void>;
	/** Re-render the widget (its hint reflects auto-mode). */
	refresh: (ctx: ExtensionContext) => void;
	/** `repo/branch` label for the herdr HITL ping. */
	label: () => string;
	/** Whether the notes editor is open — auto-run pauses so a save can't clobber task state. */
	editorOpen: () => boolean;
	/** Resolved, possibly user-overridden shortcut keys. */
	shortcuts: ShortcutConfig;
	/**
	 * Called once when the queue becomes spent (only done tasks and/or a summary heading remain)
	 * after it was actually used. The caller decides what to do (confirm+rebuild vs. a passive
	 * notice); this module only detects the drained state. Optional; skipped when absent.
	 */
	onDrained?: (ctx: ExtensionContext) => Promise<void>;
}

/** Public surface of the queue controller used by the factory. */
export interface QueueController {
	isAuto: () => boolean;
	isBlocked: () => boolean;
	reset: () => void;
}

/** Wire the note-as-prompt-queue and return its control surface. */
export function createQueue(deps: QueueDeps): QueueController {
	const { pi } = deps;
	let auto = false;
	// `blocked` drives the widget hint's unlock instruction and, inside herdr, mirrors
	// into the sidebar via a strictly-paired `herdr:blocked` event (one true <-> one false).
	let blocked = false;
	// A dispatch has run this queue at least once — gates the drained-note callback so a
	// fresh (never-run) note is not flagged as drained.
	let usedQueue = false;
	// The drained callback has already fired for the current spent state (avoids re-nagging).
	let drainedHandled = false;
	// Auto-run is paused because the user has an unsent draft — notify only on the transition.
	let draftPaused = false;
	function setBlocked(active: boolean, label?: string): void {
		if (active === blocked) return;
		blocked = active;
		if (process.env.HERDR_ENV !== "1") return;
		try {
			pi.events.emit(
				"herdr:blocked",
				active ? { active: true, label } : { active: false },
			);
		} catch {
			// Best-effort: the herdr integration may be absent or older.
		}
	}

	/** Whether the user has unsent text in the core input editor (never clobber their typing). */
	function hasDraft(ctx: ExtensionContext): boolean {
		return ctx.hasUI && ctx.ui.getEditorText().trim() !== "";
	}

	/** Pause auto-run for an unsent draft, notifying once per pause episode. */
	function pauseForDraft(ctx: ExtensionContext): void {
		if (draftPaused) return;
		draftPaused = true;
		ctx.ui.notify(
			"Auto-run paused while you're typing — send your message to resume the queue",
			"info",
		);
	}

	async function sendPrompt(
		ctx: ExtensionContext,
		line: number,
		text: string,
		deliverAs?: "followUp",
	): Promise<void> {
		// Send as a real user message so the dispatched prompt shows in the transcript exactly
		// as if the user typed it. From idle (manual step / priming) a plain send starts the turn;
		// from inside session_stop (auto-advance) "followUp" queues it for the post-settle drain
		// (a plain send would throw AgentBusyError while the settling turn is still streaming).
		// Any dispatch resumes the queue — clear a prior human-in-the-loop or draft pause, and mark
		// the queue as used so the drained-note callback can fire once it later empties.
		setBlocked(false);
		usedQueue = true;
		draftPaused = false;
		drainedHandled = false;
		pi.sendUserMessage(text, deliverAs ? { deliverAs } : undefined);
		await deps.persist(ctx, markInflight(deps.content(), line));
	}

	async function haltAtBarrier(ctx: ExtensionContext): Promise<void> {
		auto = false;
		setBlocked(true, deps.label());
		deps.refresh(ctx);
		ctx.ui.notify(
			`Queue paused at --- (human in the loop) — ${humanizeKey(deps.shortcuts.queueStep)} to pass`,
			"info",
		);
		await pingHerdr(pi, deps.label());
	}

	/** Feed the next line while the agent is idle (prompt -> send, barrier -> halt). */
	async function feedIdle(ctx: ExtensionContext): Promise<void> {
		const head = findHead(deps.content());
		if (head.kind === "prompt") {
			if (hasDraft(ctx)) return pauseForDraft(ctx);
			await sendPrompt(ctx, head.line, head.text);
		} else if (head.kind === "barrier") await haltAtBarrier(ctx);
	}

	async function step(ctx: ExtensionContext): Promise<void> {
		if (auto) {
			ctx.ui.notify(
				"Auto-run is on — toggle it off (Ctrl+shift+down) to step manually",
				"info",
			);
			return;
		}
		// A manual queue-step is the human engaging — clear any pause state.
		setBlocked(false);
		const head = findHead(deps.content());
		if (head.kind === "empty") {
			ctx.ui.notify("Note queue is empty", "info");
			return;
		}
		if (head.kind === "barrier") {
			await deps.persist(ctx, removeBarrier(deps.content(), head.line));
			ctx.ui.notify("Passed --- barrier", "info");
			return;
		}
		// Plain send from idle starts the turn; mid-turn (thinking) a plain send throws
		// AgentBusyError, so deliver as a follow-up that drains after the current turn settles.
		await sendPrompt(
			ctx,
			head.line,
			head.text,
			ctx.isIdle() ? undefined : "followUp",
		);
	}

	async function toggle(ctx: ExtensionContext): Promise<void> {
		auto = !auto;
		deps.refresh(ctx);
		ctx.ui.notify(auto ? "Queue auto-run ON" : "Queue auto-run OFF", "info");
		// Prime: session_stop won't fire while the agent is already idle.
		if (!auto || !ctx.isIdle()) return;
		await feedIdle(ctx);
	}

	/** In auto-run, advance after a settle: halt on failure/barrier, else feed one task. */
	async function autoAdvance(
		failed: boolean,
		ctx: ExtensionContext,
	): Promise<void> {
		if (failed) {
			auto = false;
			deps.refresh(ctx);
			return;
		}
		if (deps.editorOpen()) return;
		const head = findHead(deps.content());
		if (head.kind === "empty") return;
		if (head.kind === "barrier") {
			await haltAtBarrier(ctx);
			return;
		}
		if (hasDraft(ctx)) return pauseForDraft(ctx);
		// Feed the next line as a follow-up user message (visible in the transcript) instead of an
		// invisible additionalContext continuation. After settle the agent auto-drains the follow-up
		// into a fresh turn whose session_stop re-enters here, draining one visible user turn per
		// line with no SESSION_STOP_CONTINUATION_CAP ceiling.
		await sendPrompt(ctx, head.line, head.text, "followUp");
	}

	/**
	 * After a settle, invoke `deps.onDrained` once when the queue is spent (only done tasks
	 * and/or a summary heading remain) AND was actually used (`usedQueue`) — skipped while
	 * editing, while the user has a draft, or once already fired for this spent state. The
	 * callback decides the UX (confirm+rebuild vs. passive notice); this only detects drain.
	 */
	async function maybeOfferRefresh(ctx: ExtensionContext): Promise<void> {
		if (deps.onDrained === undefined || !ctx.hasUI) return;
		const note = deps.content();
		// `isQueueSpent` ignores in-flight tasks: the last one was just fed and is still running.
		const inflight = completeInflight(note) !== note;
		if (!usedQueue || inflight || !isQueueSpent(note)) {
			drainedHandled = false;
			return;
		}
		if (drainedHandled || deps.editorOpen() || hasDraft(ctx)) return;
		drainedHandled = true;
		await deps.onDrained(ctx);
	}

	/** A turn settled: mark the in-flight task done (manual or auto), then advance auto-run. */
	async function settle(failed: boolean, ctx: ExtensionContext): Promise<void> {
		const completed = completeInflight(deps.content());
		if (completed !== deps.content()) await deps.persist(ctx, completed);
		if (auto) await autoAdvance(failed, ctx);
		// Not awaited: the drained callback may ask the human, and omp cuts an event handler
		// (dismissing its dialog) after 30 seconds and holds the turn open until it returns.
		maybeOfferRefresh(ctx).catch((err: unknown): void =>
			pi.logger.error(
				`[planqueue] drained-queue prompt failed: ${err instanceof Error ? err.message : String(err)}`,
			),
		);
	}

	pi.on("session_stop", (event, ctx) => {
		const last = event.last_assistant_message;
		// `AgentMessage` is a union; only its assistant variant carries `stopReason`.
		const failed =
			last?.role === "assistant" &&
			(last.stopReason === "error" || last.stopReason === "aborted");
		return settle(failed, ctx);
	});

	// omp skips `session_stop` when the user interrupts the turn (Esc); without this the
	// task would stay in flight and auto-run would resume after the user's next message.
	pi.on("agent_end", async (event, ctx) => {
		if (event.willContinue) return;
		const last = event.messages.findLast((m) => m.role === "assistant");
		if (last?.stopReason === "aborted") await settle(true, ctx);
	});

	pi.registerShortcut(deps.shortcuts.queueStep as KeyId, {
		description:
			"Queue: send the next note line (delete a --- barrier to pass it)",
		handler: (ctx: ExtensionContext): Promise<void> =>
			step(ctx).catch((err: unknown): void =>
				pi.logger.error(
					`[planqueue] queue-step failed: ${err instanceof Error ? err.message : String(err)}`,
				),
			),
	});
	pi.registerShortcut(deps.shortcuts.queueToggleAuto as KeyId, {
		description: "Queue: toggle auto-run of the note lines",
		handler: (ctx: ExtensionContext): Promise<void> =>
			toggle(ctx).catch((err: unknown): void =>
				pi.logger.error(
					`[planqueue] queue-toggle failed: ${err instanceof Error ? err.message : String(err)}`,
				),
			),
	});

	return {
		isAuto: (): boolean => auto,
		isBlocked: (): boolean => blocked,
		reset: (): void => {
			auto = false;
			setBlocked(false);
			usedQueue = false;
			drainedHandled = false;
			draftPaused = false;
		},
	};
}
