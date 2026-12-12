"use client";

// Shared PrismLight instance. The default `Prism` export pulls in refractor/all
// (~300 languages, several hundred KB gzipped into the main bundle); PrismLight
// renders with refractor/core, into which lib/prism-languages.ts loads each
// language on demand. Pass `prismLanguageName(lang)` as the `language` prop: a
// language not loaded yet renders as plain text, with no crash. Imported from
// its own file: the package index also evaluates the full `Prism` build (and so
// refractor/all) wherever nothing tree-shakes it away, as in dev and in Node.
import SyntaxHighlighter from "react-syntax-highlighter/dist/esm/prism-light";

export { SyntaxHighlighter };
