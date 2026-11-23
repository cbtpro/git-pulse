import { useMemo, useState } from "react";
import { Alert, Button, Input, Pagination } from "@arco-design/web-react";
import { useTranslation } from "../../i18n";
import { parseCsv } from "../../services/github/FileReading";

function JsonNode({
  value,
  name,
  depth = 0,
}: {
  value: unknown;
  name: string;
  depth?: number;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(depth === 0);
  const [limit, setLimit] = useState(100);
  if (value === null || typeof value !== "object")
    return (
      <div className="gp-json-value">
        <b>{name}: </b>
        <code>{JSON.stringify(value)}</code>
      </div>
    );
  const entries = Object.entries(value);
  return (
    <details
      className="gp-json-node"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        {name} ·{" "}
        {Array.isArray(value) ? `[${entries.length}]` : `{${entries.length}}`}
      </summary>
      {open &&
        (depth >= 20 ? (
          <p>{t("嵌套层级较深，请切换源码查看。")}</p>
        ) : (
          <>
            {entries.slice(0, limit).map(([key, child]) => (
              <JsonNode key={key} name={key} value={child} depth={depth + 1} />
            ))}
            {entries.length > limit && (
              <Button onClick={() => setLimit(limit + 100)}>
                {t("显示更多")}
              </Button>
            )}
          </>
        ))}
    </details>
  );
}
export default function StructuredPreview({
  text,
  kind,
}: {
  text: string;
  kind: "json" | "csv";
}) {
  const { t } = useTranslation();
  const result = useMemo(() => {
    try {
      return kind === "json"
        ? { json: JSON.parse(text) as unknown }
        : { csv: parseCsv(text) };
    } catch {
      return { error: true };
    }
  }, [text, kind]);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  if (result.error || result.csv?.error)
    return (
      <Alert type="warning" content={t("格式无法解析，请切换源码查看。")} />
    );
  if (kind === "json")
    return (
      <div className="gp-json-preview">
        <JsonNode name="JSON" value={result.json} />
      </div>
    );
  const rows = result.csv?.rows || [];
  const filtered = rows
    .slice(1)
    .filter((row) =>
      row.some((cell) =>
        cell.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
      ),
    );
  return (
    <div className="gp-csv-preview">
      <Input
        aria-label={t("筛选表格")}
        placeholder={t("筛选表格")}
        value={query}
        onChange={(value) => {
          setQuery(value);
          setPage(1);
        }}
        allowClear
      />
      {result.csv?.truncated && (
        <Alert
          content={t(
            "表格仅预览前 2000 行和 100 列，完整内容请查看源码或下载。",
          )}
        />
      )}
      <div className="gp-table-scroll" tabIndex={0} aria-label={t("CSV 表格")}>
        <table>
          <thead>
            <tr>
              {rows[0]?.map((cell, index) => (
                <th scope="col" key={index}>
                  {cell || `#${index + 1}`}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.slice((page - 1) * 50, page * 50).map((row, index) => (
              <tr key={index}>
                {row.map((cell, i) => (
                  <td key={i}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination
        simple
        total={filtered.length}
        current={page}
        pageSize={50}
        onChange={setPage}
        aria-label={t("表格分页")}
      />
    </div>
  );
}
