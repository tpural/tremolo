import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ErrorBoundary } from "./ErrorBoundary";

describe("ErrorBoundary", () => {
  it("shows what broke, with a way to try again", () => {
    const b = new ErrorBoundary({ children: <p>fine</p>, what: "This panel" });
    expect(renderToStaticMarkup(<>{b.render()}</>)).toBe("<p>fine</p>");
    b.state = ErrorBoundary.getDerivedStateFromError(new Error("substitute of undefined"));
    const html = renderToStaticMarkup(<>{b.render()}</>);
    expect(html).toContain("This panel couldn&#x27;t be shown: substitute of undefined");
    expect(html).toContain("Try again");
    expect(html).toContain('role="status"');
  });
});
