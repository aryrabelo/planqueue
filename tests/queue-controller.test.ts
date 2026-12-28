import { expect, test } from "bun:test";
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { createQueue } from "../src/queue-controller";

type Handler = (event: unknown, ctx: ExtensionContext) => unknown;

const KEYS = {
	editNotes: "ctrl+n",
	queueStep: "ctrl+down",
	queueToggleAuto: "ctrl+shift+down",
};

/** The controller over an in-memory note and a host that records what it sends. */
function harness(note: string, onDrained?: () => Promise<void>) {
	const handlers = new Map<string, Handler>();
	const shortcuts = new Map<string, (ctx: ExtensionContext) => Promise<void>>();
	const sent: string[] = [];
	const state = { note };
	const pi = {
		on: (name: string, handler: Handler) => handlers.set(name, handler),
		registerShortcut: (
			key: string,
			options: { handler: (ctx: ExtensionContext) => Promise<void> },
		) => shortcuts.set(key, options.handler),
		sendUserMessage: (text: string) => sent.push(text),
		events: { emit: () => {} },
		exec: async () => ({ code: 0 }),
		logger: { error: () => {} },
	} as unknown as ExtensionAPI;
	const ctx = {
		hasUI: true,
		isIdle: () => true,
		ui: { notify: () => {}, getEditorText: () => "" },
	} as unknown as ExtensionContext;
	const queue = createQueue({
		pi,
		content: () => state.note,
		persist: async (_ctx, next) => {
			state.note = next;
		},
		refresh: () => {},
		label: () => "repo/main",
		editorOpen: () => false,
		shortcuts: KEYS,
		onDrained,
	});
	return {
		queue,
		sent,
		state,
		press: (key: string) => shortcuts.get(key)?.(ctx),
		emit: async (name: string, event: unknown) =>
			handlers.get(name)?.(event, ctx),
	};
}

const reply = (stopReason: string) => ({ role: "assistant", stopReason });

test("an interrupted turn, which only reaches agent_end, halts auto-run", async () => {
	const h = harness("- [ ] one\n- [ ] two");
	await h.press(KEYS.queueToggleAuto);
	expect(h.sent).toEqual(["one"]);

	await h.emit("agent_end", { messages: [reply("aborted")] });
	expect(h.queue.isAuto()).toBe(false);
	expect(h.state.note).toBe("- [x] one\n- [ ] two");

	await h.emit("session_stop", { last_assistant_message: reply("stop") });
	expect(h.sent).toEqual(["one"]);
});

test("agent_end of a finished turn leaves the advance to session_stop", async () => {
	const h = harness("- [ ] one\n- [ ] two\n- [ ] three");
	await h.press(KEYS.queueToggleAuto);
	await h.emit("session_stop", { last_assistant_message: reply("stop") });
	await h.emit("agent_end", {
		messages: [reply("aborted"), reply("stop")],
	});
	expect(h.sent).toEqual(["one", "two"]);
	expect(h.queue.isAuto()).toBe(true);
	expect(h.state.note).toBe("- [x] one\n- [>] two\n- [ ] three");
});

test("the drained-queue question waits for the last task to finish", async () => {
	let asked = 0;
	const h = harness("- [ ] one\n- [ ] two", async () => {
		asked++;
	});
	await h.press(KEYS.queueToggleAuto);
	await h.emit("session_stop", { last_assistant_message: reply("stop") });
	expect(h.state.note).toBe("- [x] one\n- [>] two");
	expect(asked).toBe(0);

	await h.emit("session_stop", { last_assistant_message: reply("stop") });
	expect(asked).toBe(1);
});

test("the drained-queue question does not hold the turn open", async () => {
	let asked = 0;
	const h = harness("- [ ] one", () => {
		asked++;
		return new Promise(() => {}); // the human never answers
	});
	await h.press(KEYS.queueStep);
	await h.emit("session_stop", { last_assistant_message: reply("stop") });
	expect(asked).toBe(1);
	expect(h.state.note).toBe("- [x] one");
});
