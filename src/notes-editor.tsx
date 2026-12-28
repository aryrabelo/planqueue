/** @jsxImportSource @oh-my-pi/pi-tui */
/**
 * The notes editor `ctx.ui.custom` mounts in the prompt's place: Enter saves,
 * Shift+Enter inserts a newline, and Esc closes returning the current buffer
 * (`ctx.ui.editor` drops it, so an unsaved draft could not be offered back).
 *
 * The `<editor>` is the view's root on purpose: omp gives the keys to the root
 * node, so a field nested in a `<col>` would never receive them.
 */

import type { KeybindingsManager } from "@oh-my-pi/pi-coding-agent";
import { type JSXNode, signal, untrack } from "@oh-my-pi/pi-tui";

/** Outcome of the notes editor: the buffer and how it was closed. */
export interface EditorResult {
	text: string;
	submitted: boolean;
}

interface Buffer {
	readonly text: string;
	readonly cursor: number;
}

export function NotesEditor(props: {
	readonly text: string;
	readonly maxLines: number;
	readonly keybindings: KeybindingsManager;
	readonly onCopy: (text: string) => void;
	readonly onClose: (result: EditorResult) => void;
}): JSXNode {
	const buffer = signal<Buffer>({
		text: props.text,
		cursor: props.text.length,
	});
	const undo: Buffer[] = [];
	return (
		<editor
			text={() => buffer().text}
			cursor={() => buffer().cursor}
			sendable={false}
			maxLines={props.maxLines}
			placeholder={() =>
				buffer().text === "" ? "One task per line" : undefined
			}
			onEdit={(edit) => {
				const current = untrack(buffer);
				// Made against other text: applying its offsets would corrupt the buffer.
				if (edit.len !== current.text.length) return;
				const text =
					current.text.slice(0, edit.from) +
					edit.text +
					current.text.slice(edit.to);
				if (text !== current.text) undo.push(current);
				buffer.set({ text, cursor: edit.cursor });
			}}
			onUndo={() => {
				const previous = undo.pop();
				if (previous) buffer.set(previous);
			}}
			onKey={(key) => {
				if (key.kind === "release") return false;
				const { text } = untrack(buffer);
				if (key.id === "enter") props.onClose({ text, submitted: true });
				else if (key.id === "escape" || key.id === "ctrl+c")
					props.onClose({ text, submitted: false });
				else if (props.keybindings.matches(key, "app.clipboard.copyPrompt"))
					props.onCopy(text);
				else return false;
				return true;
			}}
		/>
	);
}
