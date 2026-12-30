"use client";

import type { JSX } from "react";
import { LogOut, Menu, Settings, Users, X } from "lucide-react";

interface DashboardSidebarProps {
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
  onOpenCreateGroup: () => void;
  onOpenSettings: () => void;
  onLogout: () => void;
}

/** Slide-out dashboard menu opened from the hamburger button at the top left. */
export function DashboardSidebar({
  isOpen,
  onToggle,
  onClose,
  onOpenCreateGroup,
  onOpenSettings,
  onLogout,
}: DashboardSidebarProps): JSX.Element {
  return (
    <>
      {isOpen && (
        <button
          type="button"
          aria-label="Close menu overlay"
          className="fixed inset-0 z-50 cursor-default bg-black/60"
          onClick={onClose}
        />
      )}

      <button
        type="button"
        onClick={onToggle}
        aria-label={isOpen ? "Close menu" : "Open menu"}
        aria-controls="dashboard-menu"
        aria-expanded={isOpen}
        title={isOpen ? "Close menu" : "Open menu"}
        className="fixed left-3 top-3 z-[60] rounded-lg border border-slate-700 bg-slate-900/90 p-2 text-blue-400 shadow-lg backdrop-blur transition hover:bg-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
      >
        {isOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
      </button>

      <aside
        id="dashboard-menu"
        aria-label="Dashboard menu"
        aria-hidden={!isOpen}
        inert={!isOpen}
        className={`fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col bg-slate-900 shadow-2xl transition-transform duration-300 ease-in-out ${
          isOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-16 shrink-0 items-center border-b border-slate-800 pl-16 pr-4">
          <span className="text-sm font-semibold uppercase tracking-wide text-slate-400">
            Menu
          </span>
        </div>

        <nav aria-label="Dashboard actions" className="flex flex-col gap-1 p-3">
          <button
            type="button"
            onClick={onOpenCreateGroup}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-slate-200 transition hover:bg-blue-900/50 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <Users className="h-5 w-5 text-blue-400" />
            New group
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-slate-200 transition hover:bg-blue-900/50 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <Settings className="h-5 w-5 text-slate-300" />
            Settings
          </button>
          <div className="my-2 border-t border-slate-800" />
          <button
            type="button"
            onClick={onLogout}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-red-400 transition hover:bg-red-900/40 hover:text-red-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
          >
            <LogOut className="h-5 w-5" />
            Log out
          </button>
        </nav>
      </aside>
    </>
  );
}
