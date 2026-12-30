import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || 'Unexpected workspace error.' };
  }

  componentDidCatch(error: Error) {
    console.error('ScholarGraph ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen w-full flex items-center justify-center bg-[#f7f8fa] dark:bg-[#0e1117] p-6">
          <div className="max-w-md w-full rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822] p-6 space-y-4 text-center">
            <AlertTriangle className="w-7 h-7 text-amber-600 dark:text-amber-400 mx-auto" />
            <div className="space-y-1">
              <h1 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Something went wrong
              </h1>
              <p className="text-xs text-slate-600 dark:text-slate-400 break-words">
                {this.state.message}
              </p>
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reload workspace
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
