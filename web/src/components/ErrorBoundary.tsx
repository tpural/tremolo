import { Component, type ReactNode } from "react";

interface Props {
  children: ReactNode;
  /** What failed, for the message: "This panel", "This page". */
  what?: string;
  /** When this changes (a new page, a new query), the boundary tries again. */
  reset?: unknown;
}

/**
 * ErrorBoundary keeps one broken part from blanking the whole app: what's inside shows a short
 * note and a button to try again, and everything around it keeps working.
 */
export class ErrorBoundary extends Component<Props, { error?: unknown }> {
  state: { error?: unknown } = {};

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  componentDidCatch(error: unknown) {
    console.error(error);
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error !== undefined && prev.reset !== this.props.reset) this.setState({ error: undefined });
  }

  render() {
    if (this.state.error === undefined) return this.props.children;
    const text = this.state.error instanceof Error ? this.state.error.message : String(this.state.error);
    return (
      <div role="status" className="flex flex-col items-center gap-1.5 py-6 text-center text-sm">
        <p className="max-w-prose break-words text-bad-ink">
          {this.props.what ?? "This part"} couldn't be shown: {text}
        </p>
        <button type="button" onClick={() => this.setState({ error: undefined })} className="rounded-md px-2 py-0.5 text-muted hover:bg-panel-2 hover:text-fg">
          Try again
        </button>
      </div>
    );
  }
}
