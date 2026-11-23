import { Highlight } from "prism-react-renderer";
import { codeLanguage } from "../../services/github/RepositoryFiles";

const theme = { plain: {}, styles: [] };
export default function CodePreview({
  text,
  name,
  wrap = false,
}: {
  text: string;
  name: string;
  wrap?: boolean;
}) {
  return (
    <Highlight code={text} language={codeLanguage(name)} theme={theme}>
      {({ tokens, getTokenProps }) => (
        <pre
          className={`gp-code gp-code-highlight${wrap ? " is-wrapped" : ""}`}
          tabIndex={0}
          aria-label={name}
        >
          <code>
            {tokens.map((line, index) => (
              <span className="gp-code-line" key={index}>
                <span className="gp-code-number" aria-hidden="true">
                  {index + 1}
                </span>
                <span className="gp-code-text">
                  {line.map((token, key) => (
                    <span key={key} {...getTokenProps({ token })} />
                  ))}
                </span>
              </span>
            ))}
          </code>
        </pre>
      )}
    </Highlight>
  );
}
