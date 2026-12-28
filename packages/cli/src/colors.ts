/**
 * Shared ANSI terminal styling matching `scripts/live-e2e.ts` and
 * `scripts/verify/dispute-and-images.ts`.
 *
 * Automatically disables ANSI codes when `NO_COLOR` is set or neither
 * stdout nor stderr is a TTY (unless `FORCE_COLOR=1` is set).
 */
export interface ColorPalette {
  banner: (s: string) => string;
  step: (s: string) => string;
  label: (s: string) => string;
  value: (s: string) => string;
  id: (s: string) => string;
  url: (s: string) => string;
  responseHdr: (s: string) => string;
  responseBody: (s: string) => string;
  ok: (s: string) => string;
  okBold: (s: string) => string;
  warn: (s: string) => string;
  err: (s: string) => string;
  magenta: (s: string) => string;
}

export function createPalette(enabled?: boolean): ColorPalette {
  const useColor =
    enabled ??
    (process.env.FORCE_COLOR === "1" ||
      ((Boolean(process.stdout.isTTY) || Boolean(process.stderr.isTTY)) && !process.env.NO_COLOR));

  const wrap = (code: string, text: string) =>
    useColor ? `\x1b[${code}m${text}\x1b[0m` : text;

  return {
    banner: (s: string) => wrap("1;36", s),      // bold cyan
    step: (s: string) => wrap("1;34", s),        // bold blue
    label: (s: string) => wrap("90", s),         // muted gray
    value: (s: string) => wrap("1;97", s),       // bright white bold
    id: (s: string) => wrap("37", s),            // white
    url: (s: string) => wrap("4;36", s),         // underlined cyan
    responseHdr: (s: string) => wrap("1;32", s), // bold green
    responseBody: (s: string) => wrap("97", s),  // bright white
    ok: (s: string) => wrap("32", s),            // green
    okBold: (s: string) => wrap("1;32", s),      // bold green
    warn: (s: string) => wrap("33", s),          // yellow
    err: (s: string) => wrap("1;31", s),         // bold red
    magenta: (s: string) => wrap("35", s),       // magenta (checkpoints / tools / protocol)
  };
}

/**
 * LOW-2 defense: strips ANSI CSI/OSC escape sequences and unsafe control characters from
 * untrusted remote text before rendering into a styled terminal session.
 */
export function sanitizeTerminalText(input: string): string {
  return input
    // OSC sequences: ESC ] ... (BEL | ST)
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    // CSI sequences: ESC [ ... final byte
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    // Other 2-byte ESC sequences
    .replace(/\x1b[@-Z\\-_]/g, "")
    // All other control characters but tab and line feed. A carriage return would let a model
    // overwrite the start of its own line; without it, Windows line breaks still work.
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
}

/**
 * Whether one output stream should be coloured. Checked per stream so that `inferenx chat > file`
 * or `inferenx status | jq` get plain text while the terminal still shows colours.
 */
export function streamSupportsColor(stream: { isTTY?: boolean }): boolean {
  if (process.env.NO_COLOR) return false;
  return process.env.FORCE_COLOR === "1" || Boolean(stream.isTTY);
}

/** Whether text goes to a terminal, where control codes from a model must not be obeyed. */
export function isTerminal(stream: { isTTY?: boolean }): boolean {
  return Boolean(stream.isTTY) || streamSupportsColor(stream);
}

interface OutputStreams {
  stdout: (chunk: string) => void;
  stderr: (chunk: string) => void;
}

/**
 * Lets commands paint freely: colours are removed from whichever stream does not show them, so
 * `inferenx agent run ... > report.txt` writes plain text while the terminal stays coloured.
 */
export function colorPerStream<T extends OutputStreams>(io: T): T {
  const plain = (write: (chunk: string) => void, stream: { isTTY?: boolean }) =>
    streamSupportsColor(stream)
      ? write
      : (chunk: string) => write(chunk.replace(/\x1b\[[0-9;]*m/g, ""));
  return {
    ...io,
    stdout: plain(io.stdout, process.stdout),
    stderr: plain(io.stderr, process.stderr),
  };
}

/** Colours help text: the title, section headings and command names. */
export function paintHelp(text: string, c: ColorPalette): string {
  return text
    .split("\n")
    .map((line, i) => {
      if (i === 0) return c.banner(line);
      if (/^\S.*:$/.test(line)) return c.step(line);
      return line.replace(/^( {2})(\S+)/, (_, indent: string, name: string) => indent + c.value(name));
    })
    .join("\n");
}

/** Colours the links in a line of text. */
export function paintLinks(text: string, c: ColorPalette): string {
  return text.replace(/https?:\/\/\S+/g, (link) => c.url(link));
}

/** Colours the keys and values of indented JSON. */
export function paintJson(value: unknown, c: ColorPalette): string {
  return JSON.stringify(value, null, 2).replace(
    /^(\s*)("(?:[^"\\]|\\.)*")(: )(.*?)(,?)$/gm,
    (_, indent: string, key: string, colon: string, val: string, comma: string) => {
      const painted = /^[[{]/.test(val) ? val : /^"https?:/.test(val) ? c.url(val) : c.value(val);
      return `${indent}${c.label(key)}${colon}${painted}${comma}`;
    },
  );
}
