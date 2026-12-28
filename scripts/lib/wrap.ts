/**
 * Wraps long lines at the width of the terminal, so that the next line starts under the text and not
 * at the edge. Importing this file does it for everything that is printed with console.log. Output
 * to a file or a pipe is left alone, unless COLUMNS says how wide it will be shown.
 */
const ANSI = /\x1b\[[0-9;]*m/g;
/** What a line may start with before its text: a badge and ID, a bullet, or a label. */
const LEAD =
  /^\s*(?:(?:PASS|FAIL|ERR|SKIP|HELD|BUG SHOWN|NOT SEEN|N\/A)\s+(?:\([\d.]+s\)\s*)?(?:[A-Z]\d\d\s)?|[›✓┃$]\s|[A-Z][\w /-]{0,16}:\s+|(?:was|now|seen):\s+|[A-Z][a-z]+ {2,})?/;

const width = (text: string) => [...text.replace(ANSI, "")].length;

function wrapLine(line: string, columns: number, indent?: number): string {
  if (width(line) <= columns) return line;
  const lead = line.replace(ANSI, "").match(LEAD)![0].length;
  const hang = indent ?? Math.min(lead, Math.floor(columns / 2));
  // Keep the bar in front of every line that a model wrote.
  const bar = /^\s*┃/.test(line.replace(ANSI, "")) ? line.slice(0, line.indexOf("┃") + 1).concat("\x1b[0m ") : undefined;
  const color = bar ? (line.slice(line.indexOf("┃")).match(/ (\x1b\[[0-9;]*m)/)?.[1] ?? "") : "";
  const start = bar ? (color ? bar : bar.replace(ANSI, "")) + color : " ".repeat(hang);
  let out = "";
  let used = 0;
  for (const part of line.match(/\s+|\S+/g) ?? []) {
    const size = width(part);
    const blank = part.trim() === "";
    if (used + size > columns && used > hang) {
      out = `${out.trimEnd()}\n${start}`;
      used = hang;
      if (blank) continue;
    }
    out += part;
    used += size;
  }
  return out;
}

export function wrap(text: string, columns = terminalColumns(), indent?: number): string {
  if (!columns || columns < 40) return text;
  return text.split("\n").map((line) => wrapLine(line, columns, indent)).join("\n");
}

export function terminalColumns(): number | undefined {
  return process.stdout.columns ?? (Number(process.env.COLUMNS) || undefined);
}

for (const name of ["log", "error"] as const) {
  const print = console[name].bind(console);
  console[name] = (...args: unknown[]) => (args.length === 1 && typeof args[0] === "string" ? print(wrap(args[0])) : print(...args));
}
