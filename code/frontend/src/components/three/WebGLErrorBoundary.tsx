import React from 'react';
import { AlertTriangle } from 'lucide-react';

interface WebGLErrorBoundaryProps {
  children: React.ReactNode;
  fallback?: React.ReactNode;
  onFallbackAction?: () => void;
  fallbackActionLabel?: string;
}

interface WebGLErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class WebGLErrorBoundary extends React.Component<
  WebGLErrorBoundaryProps,
  WebGLErrorBoundaryState
> {
  constructor(props: WebGLErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): WebGLErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'WebGL context could not be initialized.',
    };
  }

  override render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }
      return (
        <div className="flex h-full min-h-[320px] flex-col items-center justify-center rounded-xl border border-dashed border-amber-400/50 bg-slate-50 p-6 text-center dark:border-amber-500/30 dark:bg-[#060911]">
          <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-amber-50 text-amber-600 ring-1 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-400 dark:ring-amber-500/30">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            3D WebGL View Unavailable
          </h3>
          <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
            {this.state.message}
          </p>
          {this.props.onFallbackAction && (
            <button
              onClick={this.props.onFallbackAction}
              className="mt-4 cursor-pointer rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-sky-700"
            >
              {this.props.fallbackActionLabel || 'Switch to 2D Mesh'}
            </button>
          )}
        </div>
      );
    }

    return this.props.children;
  }
}
