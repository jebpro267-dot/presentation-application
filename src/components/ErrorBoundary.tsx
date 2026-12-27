import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = { children: ReactNode };
type State = { error: Error | null };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("StageDesk error boundary caught:", error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="error-fallback">
          <h1>StageDesk encountered an error</h1>
          <p>{this.state.error.message}</p>
          <button
            className="button primary"
            onClick={() => this.setState({ error: null })}
          >
            Recover workspace
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

