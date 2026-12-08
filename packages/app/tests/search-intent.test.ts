import { expect, it } from "vitest";
import { searchIntent } from "../src/utils/searchIntent";

it.each([
  "user:cbtpro 初探微前端技术",
  "org:github language:TypeScript",
  "repo:cbtpro/docs-use-docusaurus 初探微前端技术",
  "topic:micro-frontends stars:>10",
])(
  "keeps GitHub qualifiers as filters rather than category selectors: %s",
  (query) => {
    expect(searchIntent(query)).toEqual({
      searchQuery: query,
      repositoryQuery: query,
    });
  },
);

it("normalizes spaces after qualifier colons without changing quoted text", () => {
  expect(
    searchIntent('user: cbtpro "org: example" 初探微前端技术').searchQuery,
  ).toBe('user:cbtpro "org: example" 初探微前端技术');
});

it("keeps explicit type selection separate from ownership filters", () => {
  expect(searchIntent("type:code user: cbtpro 初探微前端技术")).toMatchObject({
    explicit: true,
    scope: "code",
    searchQuery: "user:cbtpro 初探微前端技术",
  });
  expect(searchIntent("type:users cbtpro in:login")).toMatchObject({
    scope: "users",
    searchQuery: "cbtpro in:login",
  });
});
