import "@arco-design/web-react/es/InputNumber/style/css.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Input, InputNumber, Message } from "@arco-design/web-react";
import { ChevronDown, ChevronUp, Link as LinkIcon } from "lucide-react";
import { useTranslation } from "../../i18n";
import { findText, type TextMatch } from "../../services/github/FileReading";
import { fileLink } from "../../services/github/RepositoryBrowser";
import { copyText } from "../../utils/clipboard";
import type { FileContext } from "./RepositoryImage";
export type LineSelection = { start: number; end: number };
export function FileTextTools({
  text,
  context,
  path,
  root,
  query,
  onQuery,
  selection,
  onSelect,
}: {
  text: string;
  context: FileContext;
  path: string;
  root: React.RefObject<HTMLElement>;
  query: string;
  onQuery: (value: string) => void;
  selection: LineSelection;
  onSelect: (value: LineSelection) => void;
}) {
  const { t } = useTranslation();
  const matches = useMemo(() => findText(text, query), [text, query]);
  const [current, setCurrent] = useState(0);
  const search = useRef<React.ComponentRef<typeof Input>>(null);
  const count = text.split("\n").length;
  const reveal = (line: number) =>
    root.current
      ?.querySelector(`[data-code-line="${line}"]`)
      ?.scrollIntoView({ block: "center", inline: "nearest" });
  useEffect(() => {
    setCurrent(0);
    if (matches[0]) onSelect({ start: matches[0].line, end: matches[0].line });
  }, [matches]);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (selection.start) reveal(selection.start);
    });
    return () => cancelAnimationFrame(frame);
  }, [selection.start]);
  useEffect(() => {
    const target = root.current;
    const key = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        search.current?.focus();
      }
    };
    target?.addEventListener("keydown", key);
    return () => target?.removeEventListener("keydown", key);
  }, [root]);
  const step = (offset: number) => {
    if (!matches.length) return;
    const next = (current + offset + matches.length) % matches.length;
    setCurrent(next);
    onSelect({ start: matches[next].line, end: matches[next].line });
    reveal(matches[next].line);
  };
  return (
    <div className="gp-file-text-tools">
      <Input
        className="gp-find-input"
        ref={search}
        aria-label={t("文件内搜索")}
        placeholder={t("文件内搜索")}
        allowClear
        value={query}
        onChange={onQuery}
        onPressEnter={(event) => step(event.shiftKey ? -1 : 1)}
      />
      <span role="status">
        {query
          ? `${matches.length ? current + 1 : 0}/${matches.length}${matches.length === 5000 ? "+" : ""}`
          : ""}
      </span>
      <Button
        aria-label={t("上一个匹配")}
        icon={<ChevronUp size={15} />}
        disabled={!matches.length}
        onClick={() => step(-1)}
      />
      <Button
        aria-label={t("下一个匹配")}
        icon={<ChevronDown size={15} />}
        disabled={!matches.length}
        onClick={() => step(1)}
      />
      <InputNumber
        aria-label={t("起始行")}
        precision={0}
        min={1}
        max={count}
        value={selection.start || 1}
        onChange={(value) =>
          onSelect({
            start: value || 1,
            end: Math.max(value || 1, selection.end),
          })
        }
      />
      <span>—</span>
      <InputNumber
        aria-label={t("结束行")}
        precision={0}
        min={selection.start || 1}
        max={count}
        value={selection.end || selection.start || 1}
        onChange={(value) =>
          onSelect({ start: selection.start || 1, end: value || 1 })
        }
      />
      <Button onClick={() => reveal(selection.start || 1)}>
        {t("定位行")}
      </Button>
      <Button
        icon={<LinkIcon size={14} />}
        onClick={() => {
          void copyText(
            fileLink(
              context.owner,
              context.name,
              context.ref,
              path,
              selection.start || 1,
              selection.end,
            ),
          ).then(
            () => Message.success(t("已复制")),
            () => Message.error(t("复制失败，请手动复制")),
          );
        }}
      >
        {t("复制行链接")}
      </Button>
    </div>
  );
}
export function MarkedText({
  text,
  matches,
}: {
  text: string;
  matches: TextMatch[];
}) {
  let start = 0;
  const nodes: React.ReactNode[] = [];
  for (const match of matches) {
    nodes.push(
      text.slice(start, match.start),
      <mark key={match.start}>{text.slice(match.start, match.end)}</mark>,
    );
    start = match.end;
  }
  nodes.push(text.slice(start));
  return <>{nodes}</>;
}
