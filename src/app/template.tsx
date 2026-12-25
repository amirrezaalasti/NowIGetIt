import { ViewTransition, type ReactNode } from "react";

/** Every page fades out and the next one rises into its place. The header stays put. */
export default function Template({ children }: { children: ReactNode }) {
  return (
    <ViewTransition enter="page" exit="page" default="none">
      {children}
    </ViewTransition>
  );
}
