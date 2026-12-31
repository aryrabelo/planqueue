import { expect, test } from "bun:test";
import type { WidgetStyle } from "@aryrabelo/planqueue-core";
import { stripEscapes } from "@oh-my-pi/pi-tui/text/ansi";
import { visibleWidth } from "@oh-my-pi/pi-tui/text/width";
import { panelRowBudget, renderPanel, wrapLine } from "../src/panel";

const paint = (t: string): string => `\x1b[33m${t}\x1b[39m`;
const style: WidgetStyle = {
	title: paint("PlanQueue · Notes"),
	hook: "└",
	indent: "  ",
	hint: paint,
	body: paint,
	shortcut: paint,
	taskPending: paint,
	taskInflight: paint,
	taskDone: paint,
	strike: (t) => `\x1b[9m${t}\x1b[29m`,
	continuation: paint,
};
const KEYS = "(Ctrl+N · Ctrl+↓ queue · Ctrl+Shift+↓ auto) · Ctrl+H hide";

function panel(content: string, width: number, terminalRows: number): string[] {
	const rows = renderPanel(content, {
		style,
		shortcut: KEYS,
		emptyHint: "(empty)",
		version: "v1.2.3",
		width,
		maxRows: panelRowBudget(terminalRows),
	}).map(stripEscapes);
	for (const row of rows) expect(visibleWidth(row)).toBeLessThanOrEqual(width);
	return rows;
}

const long = "palavras de um detalhe comprido que quebra ".repeat(6).trim();
const steps = (names: string[], mark = " "): string =>
	names.map((n) => `- [${mark}] ${n} ${long}\n  ${long}`).join("\n");

test("a wrapping note stays inside the terminal's share at any size", () => {
	const note = `# ${long}\n${steps(["um", "dois", "tres", "quatro"])}`;
	for (const width of [36, 40, 72, 160]) {
		for (const [terminalRows, budget] of [
			[12, 6],
			[24, 8],
			[30, 10],
			[42, 14],
			[60, 19],
			[200, 19],
		] as const) {
			const rows = panel(note, width, terminalRows);
			expect(rows.length).toBe(budget);
			expect(rows.some((r) => r.includes("☐ um"))).toBe(true);
			expect(rows.some((r) => r.includes("(Ctrl+N"))).toBe(true);
			expect(rows.at(-1)).toContain("… more in the note");
		}
	}
});

test("finished steps never push the current task out", () => {
	const note = `# Topic\n${steps(["feito1", "feito2"], "x")}\n${steps(["atual"])}`;
	const rows = panel(note, 40, 24);
	expect(rows[1]).toContain("# Topic");
	expect(rows[2]).toContain("☐ atual");
});

test("a note that fits is whole and not marked as cut", () => {
	const rows = panel("# Topic\n\n- [ ] one\n  detail\n- [ ] two", 80, 60);
	expect(rows).toEqual([
		"PlanQueue · Notes",
		"  └ # Topic",
		"    ☐ one",
		"    ┆ detail",
		"    ☐ two",
		`  ${KEYS}`,
		"  v1.2.3",
	]);
});

test("short lines past the budget are marked as cut", () => {
	const note = Array.from({ length: 40 }, (_, i) => `- [ ] t${i}`).join("\n");
	const rows = panel(note, 80, 200);
	expect(rows.length).toBe(19);
	expect(rows.at(-1)).toContain("… more in the note");
});

test("continuation rows line up with the text of their line", () => {
	const rows = wrapLine(paint("    ☐ aaa bbb ccc ddd"), 14).map(stripEscapes);
	expect(rows).toEqual(["    ☐ aaa bbb", "      ccc ddd"]);
});
