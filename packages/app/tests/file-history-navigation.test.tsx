import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  MemoryRouter,
  Route,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import FileHistory from "../src/components/workspace/FileHistory";
import {
  PageStateProvider,
  RetainedRoutes,
} from "../src/components/routing/PageState";
const sha = "a".repeat(40);
const close = vi.fn();
function HistoryPage() {
  const [params] = useSearchParams();
  return params.has("commit") ? (
    <h2>Commit detail</h2>
  ) : (
    <FileHistory
      context={{
        owner: "octo",
        name: "project",
        ref: "feature/docs",
        token: "fixture",
        accountId: "account/one",
      }}
      path="docs/guide.md"
      onClose={close}
    />
  );
}
function BrowserBack() {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>Browser Back</button>;
}
afterEach(() => vi.unstubAllGlobals());
it("opens a file-history commit internally and restores the original comparison draft on browser Back", async () => {
  const fetcher = vi.fn(
    async () =>
      new Response(
        JSON.stringify([
          {
            sha,
            html_url: `https://github.com/octo/project/commit/${sha}`,
            commit: {
              message: "Update documentation\n\nDetails",
              author: { name: "Octo", date: "2026-12-01T12:00:00Z" },
            },
          },
        ]),
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  const user = userEvent.setup();
  render(
    <MemoryRouter
      initialEntries={[
        "/repo/octo/project?ref=feature%2Fdocs&path=docs%2Fguide.md&account=account%2Fone",
      ]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <PageStateProvider>
        <BrowserBack />
        <RetainedRoutes>
          <Route path="/repo/:owner/:name" element={<HistoryPage />} />
        </RetainedRoutes>
      </PageStateProvider>
    </MemoryRouter>,
  );
  const link = await screen.findByRole("link", {
    name: "Update documentation",
  });
  expect(link.getAttribute("href")).toBe(
    `/repo/octo/project?tab=commits&ref=feature%2Fdocs&commit=${sha}&account=account%2Fone`,
  );
  expect(link.getAttribute("target")).toBeNull();
  await user.click(screen.getByRole("button", { name: "设为旧版本" }));
  await user.click(link);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("heading", { name: "Commit detail" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Browser Back" }));
  expect(screen.getByRole("dialog")).toBeTruthy();
  expect(screen.getByRole("textbox", { name: "旧版本或分支" })).toHaveProperty(
    "value",
    sha,
  );
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(close).not.toHaveBeenCalled();
});
