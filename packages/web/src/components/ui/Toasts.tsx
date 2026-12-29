import { type ReactNode, createContext, useContext, useMemo } from "react";
import { readableError } from "../../lib/errors";
import { AnimatedToastStack, useAnimatedToastStack } from "./AnimatedToastStack";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface Toasts {
  /** Shows why something failed, in plain words. `failed` is a whole sentence: "The channel could not be closed." */
  fail: (failed: string, error?: unknown, action?: ToastAction) => void;
  /** Shows a result. A transaction gets a link to the explorer. */
  done: (title: string, description?: string, txUrl?: string | null) => void;
  /** Shows something that can be taken back or followed up. */
  tell: (title: string, description: string, action: ToastAction) => void;
}

const ToastContext = createContext<Toasts | null>(null);

export function useToasts(): Toasts {
  const toasts = useContext(ToastContext);
  if (!toasts) throw new Error("useToasts must be used inside ToastProvider");
  return toasts;
}

/** Long enough to read an error and to press its button. */
const LONG = 12_000;

/** Results and errors appear in a corner, so that they never move the page. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const { toasts, showToast, dismissToast, clearToasts } = useAnimatedToastStack({ defaultDuration: 6_000, limit: 4 });

  const value = useMemo<Toasts>(() => {
    const button = (action?: ToastAction) =>
      action && {
        label: action.label,
        onClick: (toast: { id: string }) => {
          dismissToast(toast.id);
          action.onClick();
        },
      };
    return {
      fail: (failed, error, action) => {
        const text = error === undefined ? "" : readableError(error, failed);
        const title = failed.replace(/\.$/, "");
        // The same failure again replaces the first one.
        showToast({
          id: failed,
          status: "error",
          title,
          description: text.startsWith(failed) ? text.slice(failed.length).trim() : text,
          action: button(action),
          duration: LONG,
        });
      },
      done: (title, description, txUrl) => {
        // An error from an earlier try is no longer true.
        clearToasts();
        showToast({
          status: "success",
          title,
          description,
          duration: txUrl ? LONG : undefined,
          action: txUrl ? { label: "View transaction", onClick: () => window.open(txUrl, "_blank", "noopener,noreferrer") } : undefined,
        });
      },
      tell: (title, description, action) =>
        void showToast({ id: title, status: "neutral", title, description, action: button(action), duration: LONG }),
    };
  }, [clearToasts, dismissToast, showToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <AnimatedToastStack toasts={toasts} onDismiss={dismissToast} placement="fixed" position="bottom-right" />
    </ToastContext.Provider>
  );
}
