import { ArrowRight, Bot } from "lucide-react";

import ProtectedRoute from "@/components/auth/ProtectedRoute";
import DashboardLayout from "@/components/dashboard/DashboardLayout";

export default function AgenticAIPage() {
  return (
    <ProtectedRoute>
      <DashboardLayout>
        <div className="mb-8">
          <p className="mb-3 text-sm font-medium text-blue-300">AI Labs / Agentic AI</p>
          <h1 className="text-4xl font-bold text-white">Agentic AI</h1>
          <p className="mt-2 max-w-2xl text-slate-400">
            Specialized AI systems designed to automate and augment complex workflows.
          </p>
        </div>

        {/* /industrial-suite/* is a proxy route handler, not a Next page: it needs a
            full same-tab document navigation, which <Link> would not do. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a
          href="/industrial-suite/login"
          className="group block max-w-xl rounded-2xl border border-slate-800 bg-slate-900 p-6 transition hover:border-blue-500 hover:bg-slate-800"
        >
          <div className="mb-5 flex items-center justify-between">
            <div className="rounded-xl bg-blue-600/20 p-3">
              <Bot className="text-blue-400" size={28} />
            </div>
            <span className="rounded-full bg-blue-500/10 px-3 py-1 text-xs font-semibold text-blue-300">
              6 Tools
            </span>
          </div>

          <h2 className="text-xl font-semibold text-white">Industrial Suite</h2>
          <p className="mt-2 text-sm text-slate-400">
            AI-powered tools for industrial operations, intelligence and decision support.
          </p>
          <span className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-blue-300">
            Open Industrial Suite
            <ArrowRight size={16} className="transition group-hover:translate-x-1" />
          </span>
        </a>
      </DashboardLayout>
    </ProtectedRoute>
  );
}
