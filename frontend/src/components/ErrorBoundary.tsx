import { Component, type ErrorInfo, type ReactNode } from 'react';

import { recordProblem } from '../lib/problems';
import { isWebApp } from '../lib/host';

interface State {
  error: Error | null;
  info: string;
}

/**
 * Last line of defence: if any component throws while rendering, show what happened
 * (with a Copy button) instead of leaving a blank window.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, info: '' };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    this.setState({ info: info.componentStack ?? '' });
    recordProblem('render', `${error.message} ${info.componentStack ?? ''}`);
    console.error('UI crashed:', error, info.componentStack);
    // for a host build that keeps count of crashes; nothing listens on the desktop
    window.dispatchEvent(new CustomEvent('wpmu-render-crash', { detail: error }));
  }

  private details(): string {
    const { error, info } = this.state;
    return `${error?.name ?? 'Error'}: ${error?.message ?? ''}\n${error?.stack ?? ''}\n${info}`.trim();
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="crash">
        <h1>WaypointMU hit a problem</h1>
        <p>Something went wrong while drawing the {isWebApp() ? 'page' : 'window'}. Your connections are not affected.</p>
        <pre className="crash-details">{this.details()}</pre>
        <div className="crash-actions">
          <button type="button" onClick={() => void navigator.clipboard?.writeText(this.details())}>
            Copy details
          </button>
          <button type="button" onClick={() => window.location.reload()}>
            {isWebApp() ? 'Reload page' : 'Reload window'}
          </button>
        </div>
      </div>
    );
  }
}
