"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

// App Router render-error boundary — reports to Sentry, then offers a retry.
// Renders its own <html>/<body> because global-error replaces the whole document.
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html>
      <body>
        <h2>Something went wrong!</h2>
        <button onClick={() => reset()}>Try again</button>
      </body>
    </html>
  );
}
