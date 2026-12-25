import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  /** Shown in the fallback UI so it's clear which window/screen crashed. */
  label?: string;
}

interface State {
  error: Error | null;
}

/** Catches otherwise-uncaught render errors (a malformed library record, a bad import, etc.) so a
 *  bug shows a recoverable message instead of a blank white window mid-service — the worst possible
 *  failure mode for software driving a live output. Does NOT catch errors in event handlers/async
 *  code (a React limitation) or a Chromium-level renderer crash — that's handled separately in
 *  electron/main.ts via 'render-process-gone', which a JS-level boundary can never catch. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[ErrorBoundary${this.props.label ? `:${this.props.label}` : ''}]`, error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 14,
            height: '100%',
            minHeight: '100vh',
            background: '#16181c',
            color: '#e9ebee',
            fontFamily: '-apple-system, system-ui, sans-serif',
            padding: 24,
            textAlign: 'center',
          }}
        >
          <div style={{ fontSize: 18, fontWeight: 600 }}>
            {this.props.label ? `${this.props.label} hit an unexpected error` : 'Something went wrong'}
          </div>
          <div style={{ fontSize: 13, color: '#aab3bd', maxWidth: 520 }}>
            Your saved library and service data were not affected. Restarting Sanctuary should clear this.
          </div>
          <div
            style={{
              fontSize: 11,
              fontFamily: 'monospace',
              color: '#8b939d',
              maxWidth: 640,
              whiteSpace: 'pre-wrap',
            }}
          >
            {this.state.error.message}
          </div>
          <button
            onClick={() => this.setState({ error: null })}
            style={{
              marginTop: 8,
              padding: '10px 18px',
              borderRadius: 8,
              border: '1px solid #30353d',
              background: '#23272d',
              color: '#e9ebee',
              fontSize: 13,
              cursor: 'pointer',
            }}
          >
            Try to continue
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
