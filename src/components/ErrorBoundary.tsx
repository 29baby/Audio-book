import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Something unexpected went wrong.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Folio runtime error:', error, info);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#ebe7de] p-6 text-[#121614] dark:bg-[#141715] dark:text-[#eae7e0]">
          <div className="folio-card max-w-md rounded-2xl bg-[#fcfbf8] p-7 text-center dark:bg-[#1c201d]">
            <h1 className="font-display text-2xl font-semibold">
              Something went wrong
            </h1>
            <p className="mt-2 text-sm text-[#49524b] dark:text-[#a4aba5] break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="folio-btn mt-5 min-h-[44px] rounded-lg border-transparent bg-[#1a3b2b] px-5 py-2 text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer"
            >
              Reload Folio
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
