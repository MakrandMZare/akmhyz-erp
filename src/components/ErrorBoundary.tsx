import React from 'react';
import firebaseConfig from '../../firebase-applet-config.json';
import { FIRESTORE_DATABASE_ID } from '../lib/firebase.ts';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  isPermissionError: boolean;
  isQuotaError: boolean;
  isDailyReadQuotaError: boolean;
}

function parseErrorDetails(error: unknown): Omit<ErrorBoundaryState, 'hasError'> {
  const raw =
    error instanceof Error ? error.message : 'An unexpected application error occurred.';

  let displayMessage = raw;
  try {
    const parsed = JSON.parse(raw) as { error?: string; operationType?: string; path?: string };
    if (parsed && typeof parsed.error === 'string') {
      displayMessage = parsed.error;
    }
  } catch {
    // Non-JSON error string
  }

  const lower = displayMessage.toLowerCase();
  const isPermissionError =
    lower.includes('missing or insufficient permissions') ||
    lower.includes('permission_denied');
  const isDailyReadQuotaError = displayMessage.includes(
    "Quota exceeded for quota metric 'Free daily read units per project (free tier database)'",
  );
  const isQuotaError = isDailyReadQuotaError || lower.includes('quota exceeded');

  if (isPermissionError) {
    displayMessage =
      'Access to this workspace record was denied by Firestore security rules. Please verify you are signed in with your authorized Google account.';
  } else if (isQuotaError) {
    displayMessage =
      'Firestore free-tier usage quota was reached. Quotas reset the next day, or you can upgrade your database plan in the Firebase Console.';
  }

  return {
    errorMessage: displayMessage,
    isPermissionError,
    isQuotaError,
    isDailyReadQuotaError,
  };
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      isPermissionError: false,
      isQuotaError: false,
      isDailyReadQuotaError: false,
    };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      ...parseErrorDetails(error),
    };
  }

  componentDidCatch(error: unknown) {
    console.error('Application ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      const upgradeUrl = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${FIRESTORE_DATABASE_ID}/data?openUpgradeDialog=true`;

      return (
        <div className="min-h-screen bg-[#F8F9FB] flex items-center justify-center p-6">
          <div className="max-w-lg w-full rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <h2 className="text-lg font-bold text-slate-900">
              {this.state.isQuotaError
                ? 'Database Quota Reached'
                : this.state.isPermissionError
                  ? 'Authorization Required'
                  : 'Something went wrong'}
            </h2>
            <p className="text-sm text-slate-600 break-words leading-relaxed">
              {this.state.errorMessage}
            </p>
            {this.state.isDailyReadQuotaError && (
              <a
                href={upgradeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block text-xs font-semibold text-[#5B14B8] underline hover:text-[#4A0D9E]"
              >
                Open Firestore Upgrade Settings
              </a>
            )}
            <div className="flex items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() =>
                  this.setState({
                    hasError: false,
                    errorMessage: '',
                    isPermissionError: false,
                    isQuotaError: false,
                    isDailyReadQuotaError: false,
                  })
                }
                className="rounded-lg bg-[#5B14B8] px-4 py-2 text-sm font-medium text-white hover:bg-[#4A0D9E] cursor-pointer"
              >
                Recover Workspace
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Reload App
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
