import { Component, type ErrorInfo, type ReactNode } from 'react';
import { buildAppError, type AppErrorInfo, type ErrorCode } from '../../config/errorCodes';
import { ErrorBox } from './ErrorBox';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  errorInfo: AppErrorInfo | null;
}

function classifyRuntimeError(err: Error): ErrorCode {
  const msg = err.message.toLowerCase();
  if (msg.includes('permission') || msg.includes('insufficient')) {
    return 'PERMISSION_DENIED';
  }
  if (msg.includes('offline') || msg.includes('network')) {
    return 'NETWORK_OFFLINE';
  }
  return 'UNKNOWN_ERROR';
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = { errorInfo: null };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const code = classifyRuntimeError(error);
    return {
      errorInfo: buildAppError(code, 'en'),
    };
  }

  public componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Uncaught application error:', error.message, info.componentStack);
  }

  public render() {
    if (this.state.errorInfo) {
      return (
        <div className="min-h-screen w-full bg-surface flex items-center justify-center p-lg">
          <div className="w-full max-w-xl">
            <ErrorBox
              error={this.state.errorInfo}
              onRetry={() => {
                this.setState({ errorInfo: null });
                window.location.assign('/dashboard');
              }}
            />
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
