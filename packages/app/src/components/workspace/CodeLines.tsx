import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Button } from "@arco-design/web-react";
import { useTranslation } from "../../i18n";
import { findText } from "../../services/github/FileReading";
import { MarkedText, type LineSelection } from "./FileTextTools";
export type CodeOptions = {
  text: string;
  name: string;
  wrap?: boolean;
  query?: string;
  selection?: LineSelection;
  onSelect?: (line: number, range: boolean) => void;
};
export function CodeLines({
  text,
  name,
  wrap,
  query = "",
  selection,
  onSelect,
  highlighted,
}: CodeOptions & { highlighted?: ReactNode[] }) {
  const { t } = useTranslation();
  const lines = useMemo(() => text.split("\n"), [text]);
  const [page, setPage] = useState(() =>
    Math.floor(Math.max(0, (selection?.start || 1) - 1) / 1000),
  );
  useEffect(() => {
    if (selection?.start) setPage(Math.floor((selection.start - 1) / 1000));
  }, [selection?.start]);
  const offset = lines.length > 1000 ? page * 1000 : 0;
  const matches = useMemo(() => {
    const result = new Map<number, ReturnType<typeof findText>>();
    for (const match of findText(text, query)) {
      if (!result.has(match.line)) result.set(match.line, []);
      result.get(match.line)!.push(match);
    }
    return result;
  }, [text, query]);
  return (
    <>
      {lines.length > 1000 && (
        <div className="gp-reader-toolbar">
          <Button disabled={page === 0} onClick={() => setPage(page - 1)}>
            {t("上一页")}
          </Button>
          <span role="status">
            {offset + 1}–{Math.min(offset + 1000, lines.length)} /{" "}
            {lines.length}
          </span>
          <Button
            disabled={offset + 1000 >= lines.length}
            onClick={() => setPage(page + 1)}
          >
            {t("下一页")}
          </Button>
        </div>
      )}
      <pre
        className={`gp-code gp-reader-code${highlighted ? " gp-code-highlight" : ""}${wrap ? " is-wrapped" : ""}`}
        tabIndex={0}
        aria-label={name}
      >
        <code>
          {lines.slice(offset, offset + 1000).map((line, index) => {
            const i = index + offset;
            return (
              <span
                key={i}
                data-code-line={i + 1}
                className={`gp-source-line${selection && i + 1 >= selection.start && i + 1 <= selection.end ? " is-selected" : ""}`}
              >
                {onSelect ? (
                  <button
                    className="gp-line-button"
                    data-number={i + 1}
                    aria-label={t("选择第 {{line}} 行", { line: i + 1 })}
                    onClick={(event) => onSelect(i + 1, event.shiftKey)}
                  />
                ) : (
                  <span
                    className="gp-line-button"
                    aria-hidden="true"
                    data-number={i + 1}
                  />
                )}
                {query ? (
                  <MarkedText text={line} matches={matches.get(i + 1) || []} />
                ) : (
                  highlighted?.[i] || line
                )}
                {i < lines.length - 1 ? "\n" : ""}
              </span>
            );
          })}
        </code>
      </pre>
    </>
  );
}
