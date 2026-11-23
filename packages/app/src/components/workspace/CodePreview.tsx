import { Highlight } from "prism-react-renderer";
import { codeLanguage } from "../../services/github/RepositoryFiles";
import { CodeLines, type CodeOptions } from "./CodeLines";

const theme = { plain: {}, styles: [] };
export default function CodePreview(options: CodeOptions) {
  const { text, name } = options;
  return (
    <Highlight code={text} language={codeLanguage(name)} theme={theme}>
      {({ tokens, getTokenProps }) => (
        <CodeLines
          {...options}
          highlighted={tokens.map((line) =>
            line.map((token, key) => (
              <span key={key} {...getTokenProps({ token })} />
            )),
          )}
        />
      )}
    </Highlight>
  );
}
