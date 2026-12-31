/**
 * Layout of the notes panel: core's note lines wrapped to the panel's width and cut to a
 * row budget. The budget counts rows as drawn, because omp gives its question form only
 * the rows the panel leaves free, down to a lone border.
 */

import {
	parseTaskLine,
	renderWidgetLines,
	type WidgetStyle,
} from "@aryrabelo/planqueue-core";
import { stripEscapes } from "@oh-my-pi/pi-tui/text/ansi";
import { wrap } from "@oh-my-pi/pi-tui/text/width";

/** Core's own cap on note lines. */
const CORE_MAX_LINES = 20;
/** Rows the panel may take on a tall terminal; below core's cap, so a note core cut never fits whole. */
const MAX_ROWS = 19;
/** Title, heading, one task row, two rows of keys and the footer. */
const MIN_ROWS = 6;
const MAX_SHORTCUT_ROWS = 2;

/** Leading blanks and glyphs (`└ ☐ `, `┆ `, `# `) that wrapped rows align past. */
const LINE_PREFIX = /^\s*(?:[^\p{L}\p{N}\s]{1,2}\s+)*/u;

/** Rows the panel may take on a terminal `terminalRows` tall. */
export function panelRowBudget(terminalRows: number): number {
	return Math.max(MIN_ROWS, Math.min(MAX_ROWS, Math.floor(terminalRows / 3)));
}

/** Wrap a styled line to `width`, aligning continuation rows with the line's text. */
export function wrapLine(line: string, width: number): string[] {
	const prefix = LINE_PREFIX.exec(stripEscapes(line))?.[0] ?? "";
	const at = line.indexOf(prefix);
	// No room for an indent, or the prefix is split by styling: wrap flush.
	if (prefix === "" || at === -1 || prefix.length * 2 > width)
		return wrap(line, Math.max(1, width));
	const rest = line.slice(0, at) + line.slice(at + prefix.length);
	const indent = " ".repeat(prefix.length);
	return wrap(rest, width - prefix.length).map((row, i) =>
		i === 0 ? row.slice(0, at) + prefix + row.slice(at) : indent + row,
	);
}

export interface PanelOptions {
	style: WidgetStyle;
	/** Key hint shown under the note. */
	shortcut: string;
	emptyHint: string;
	version: string;
	/** Cells per row. */
	width: number;
	/** Most rows to return. */
	maxRows: number;
}

/**
 * The panel's rows: title, note, key hint, footer. A note that does not fit starts at the
 * current task (under its heading, cut to one row) and the footer says there is more.
 */
export function renderPanel(content: string, options: PanelOptions): string[] {
	const { style, width, maxRows } = options;
	const note = content.split("\n").filter((line) => line.trim() !== "");
	const layout = (
		lines: readonly string[],
	): { title: string; body: string[][]; keys: string[] } => {
		const [title = "", ...rest] = renderWidgetLines(lines.join("\n"), {
			style,
			shortcut: options.shortcut,
			emptyHint: options.emptyHint,
			maxLines: CORE_MAX_LINES,
		}).filter((line) => line.trim() !== "");
		const keys = wrapLine(rest.pop() ?? "", width);
		return { title, body: rest.map((line) => wrapLine(line, width)), keys };
	};

	const whole = layout(note);
	const rows = [
		whole.title,
		...whole.body.flat(),
		...whole.keys,
		style.indent + style.hint(options.version),
	];
	if (rows.length <= maxRows) return rows;

	const current = note.findIndex((line) => {
		const { state } = parseTaskLine(line);
		return state === "inflight" || state === "pending";
	});
	const heading = /^#{1,6}\s/.test(note[0] ?? "") ? note.slice(0, 1) : [];
	const { title, body, keys } =
		current > 0 ? layout([...heading, ...note.slice(current)]) : whole;
	if (heading.length > 0) body[0] = (body[0] ?? []).slice(0, 1);
	const shownKeys = keys.slice(0, MAX_SHORTCUT_ROWS);
	return [
		title,
		...body.flat().slice(0, maxRows - shownKeys.length - 2),
		...shownKeys,
		style.indent + style.hint(`… more in the note · ${options.version}`),
	];
}
