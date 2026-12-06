/** The dev copy-edit settings, read once at boot. Only this file reads process.env for them. */
export interface CopyEditConfig {
  /** True only under `pnpm dev:copy` (VITE_COPY_EDIT=1). */
  enabled: boolean;
  /** Saved-edits file path override; undefined means the repo-root default. */
  editsFile: string | undefined;
}

export function parseCopyEditConfig(env: Record<string, string | undefined>): CopyEditConfig {
  const editsFile = env.JUSTUS_COPY_EDITS_FILE;
  return {
    enabled: env.VITE_COPY_EDIT === "1",
    editsFile: editsFile === undefined || editsFile === "" ? undefined : editsFile,
  };
}

export const copyEditConfig = parseCopyEditConfig(process.env);
