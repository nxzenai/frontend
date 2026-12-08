import Link from "next/link";
import { ArrowRight, Boxes, Bot, BrainCircuit, ClipboardCheck, Eye, Wrench } from "lucide-react";

import ProtectedRoute from "@/components/auth/ProtectedRoute";
import DashboardLayout from "@/components/dashboard/DashboardLayout";
import { industrialSuiteUrl } from "@/lib/industrialSuiteConfig";

const tools = [
  ["DocFlow", "Intelligent industrial document and workflow processing.", ClipboardCheck],
  ["Industrial Copilot", "AI assistant for industrial operations and decision support.", Bot],
  ["InventoryIQ", "Inventory intelligence, stock tracking and operational insights.", Boxes],
  ["QualityVision", "AI-powered quality inspection and visual intelligence.", Eye],
  ["Industrial Knowledge Assistant", "Ask questions across industrial knowledge and documentation.", BrainCircuit],
  ["Predictive Maintenance", "Equipment health monitoring and maintenance intelligence.", Wrench],
] as const;

export default function IndustrialSuitePage() {
  return (
    <ProtectedRoute>
      <DashboardLayout>
        <div className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <nav className="mb-3 text-sm text-slate-500" aria-label="Breadcrumb">
              <Link href="/agentic-ai" className="text-blue-300 hover:text-blue-200">Agentic AI</Link>
              <span className="mx-2">/</span>
              <span className="text-slate-400">Industrial Suite</span>
            </nav>
            <h1 className="text-4xl font-bold text-white">Industrial Suite</h1>
            <p className="mt-2 text-slate-400">AI-powered tools built for industrial operations.</p>
          </div>

          <a
            href={industrialSuiteUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-500"
          >
            Open Industrial Suite
            <ArrowRight size={16} />
          </a>
        </div>

        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {tools.map(([title, description, Icon]) => (
            <article
              key={title}
              className="group rounded-2xl border border-slate-800 bg-slate-900 p-6 transition hover:border-blue-500 hover:bg-slate-800"
            >
              <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-xl bg-blue-600/20">
                <Icon className="text-blue-400" size={25} />
              </div>
              <h2 className="text-lg font-semibold text-white">{title}</h2>
              <p className="mt-2 min-h-14 text-sm text-slate-400">{description}</p>
              <a
                href={industrialSuiteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-blue-300 hover:text-blue-200"
              >
                Open Tool
                <ArrowRight size={16} className="transition group-hover:translate-x-1" />
              </a>
            </article>
          ))}
        </div>
      </DashboardLayout>
    </ProtectedRoute>
  );
}
