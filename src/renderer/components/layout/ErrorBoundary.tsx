import React from 'react';
import { AlertTriangle, RefreshCw, ShoppingCart } from 'lucide-react';
import { Button, Card } from '@renderer/components/ui/Primitives';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  resetKey?: string | number;
  onGoHome?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error instanceof Error ? error.message : String(error),
    };
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  componentDidCatch(error: unknown): void {
    // Keep console diagnostic for packaged log inspection without crashing POS session
    console.error('[SMART POS ErrorBoundary]', error);
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-[320px] h-full w-full flex items-center justify-center p-6 bg-background">
        <Card className="max-w-lg w-full p-6 space-y-4 text-center">
          <div className="w-12 h-12 rounded-full bg-danger-soft text-danger flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-ink">Đã xảy ra lỗi hiển thị màn hình</h2>
            <p className="text-xs text-ink-secondary">
              Dữ liệu kinh doanh và giao dịch đã lưu trong cơ sở dữ liệu SQLite vẫn an toàn tuyệt đối.
            </p>
          </div>
          {this.state.errorMessage && (
            <div className="p-2.5 rounded-lg bg-surface-muted border border-border text-[11px] font-mono text-danger text-left break-words">
              {this.state.errorMessage}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <Button variant="primary" size="md" onClick={this.handleReset}>
              <RefreshCw className="w-4 h-4" /> Thử tải lại màn hình
            </Button>
            {this.props.onGoHome && (
              <Button
                variant="outline"
                size="md"
                onClick={() => {
                  this.handleReset();
                  this.props.onGoHome?.();
                }}
              >
                <ShoppingCart className="w-4 h-4" /> Về quầy POS
              </Button>
            )}
          </div>
        </Card>
      </div>
    );
  }
}
