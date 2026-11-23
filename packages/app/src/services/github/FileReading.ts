export interface TextMatch {
  line: number;
  start: number;
  end: number;
}
export function findText(text: string, query: string): TextMatch[] {
  if (!query) return [];
  // Match against original text: case conversion can change Unicode length.
  const pattern = new RegExp(
    query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    "giu",
  );
  const matches: TextMatch[] = [];
  for (const [line, value] of text.split("\n").entries()) {
    pattern.lastIndex = 0;
    for (let match = pattern.exec(value); match; match = pattern.exec(value)) {
      matches.push({
        line: line + 1,
        start: match.index,
        end: match.index + match[0].length,
      });
      if (matches.length >= 5000) return matches;
    }
  }
  return matches;
}
export function parseCsv(
  text: string,
  limit = 2000,
): { rows: string[][]; truncated: boolean; error: boolean } {
  const rows: string[][] = [];
  let row: string[] = [],
    value = "",
    quoted = false,
    truncated = false;
  const push = () => {
    if (row.length < 100) row.push(value);
    else truncated = true;
    value = "";
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') {
        value += '"';
        i++;
      } else if (quoted || value === "") quoted = !quoted;
      else value += char;
    } else if (!quoted && char === ",") {
      push();
    } else if (!quoted && (char === "\n" || char === "\r")) {
      if (char === "\r" && text[i + 1] === "\n") i++;
      push();
      rows.push(row);
      row = [];
      if (rows.length >= limit)
        return {
          rows,
          truncated: truncated || i < text.length - 1,
          error: false,
        };
    } else value += char;
  }
  if (value || row.length || text.endsWith('"')) {
    push();
    rows.push(row);
  }
  return { rows, truncated, error: quoted };
}
