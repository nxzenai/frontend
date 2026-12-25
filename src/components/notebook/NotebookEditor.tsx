"use client";

import useNotebookEditor from "@/hooks/useNotebookEditor";

import NotebookHeader from "./NotebookHeader";
import NotebookToolbar from "./NotebookToolbar";
import NotebookStatusBar from "./NotebookStatusBar";
import CellList from "./CellList";
import NotebookSidebar from "./NotebookSidebar";

export default function NotebookEditor() {
  const { notebook, loading, error, executionAvailable, executionMessage, runtimeNotice } = useNotebookEditor();

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#070B1D] text-white">
        <div className="flex flex-col items-center gap-4">
          <div className="h-12 w-12 animate-spin rounded-full border-4 border-slate-600 border-t-blue-500" />
          <p className="text-lg font-medium">
            Loading notebook...
          </p>
        </div>
      </div>
    );
  }

  if (!notebook) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#070B1D] text-white">
        <div className="rounded-xl border border-red-800 bg-red-950/40 p-8 text-center">
          <h2 className="text-2xl font-bold text-red-400">
            Notebook Not Found
          </h2>

          <p className="mt-3 text-slate-300">
            The requested notebook could not be loaded.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#070B1D] text-white">
      {/* Header */}
      <NotebookHeader />

      {/* Toolbar */}
      <NotebookToolbar />

      {runtimeNotice && (
        <div role="status" data-testid="browser-runtime-notice" className="border-b border-sky-800 bg-sky-950/50 px-8 py-2 text-sm text-sky-100">
          {runtimeNotice}
        </div>
      )}

      {!executionAvailable && executionMessage && (
        <div
          role="status"
          data-testid="execution-unavailable-banner"
          className="border-b border-amber-700 bg-amber-950/50 px-8 py-3 text-sm text-amber-100"
        >
          {executionMessage}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="border-b border-red-800 bg-red-950/60 px-8 py-3 text-sm text-red-200"
        >
          {error}
        </div>
      )}

      {/* Notebook Workspace */}
      <div className="flex min-h-0 flex-1">
        <NotebookSidebar />
        <main className="flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-7xl px-8 py-8"><CellList /></div>
        </main>
      </div>

      {/* Status Bar */}
      <NotebookStatusBar />
    </div>
  );
}
