"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { CATEGORIES, CONDITIONS, errorMessage, type Category } from "@/lib/labels";
import { useToday } from "@/lib/useToday";

export function ToolsView({ isAdmin }: { isAdmin: boolean }) {
  const [category, setCategory] = useState<Category | "">("");
  const today = useToday();
  const tools = useQuery(api.tools.list, !today ? "skip" : category ? { category, today } : { today });
  const adminRemove = useMutation(api.tools.adminRemove);

  return (
    <div>
      <div className="mb-4 flex items-center gap-2">
        <label htmlFor="category" className="text-sm text-stone-600">
          Category
        </label>
        <select
          id="category"
          className="input w-auto"
          value={category}
          onChange={(e) => setCategory(e.target.value as Category | "")}
        >
          <option value="">All</option>
          {Object.entries(CATEGORIES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>

      {tools === undefined ? (
        <p className="text-stone-500">Loading…</p>
      ) : tools.length === 0 ? (
        <p className="text-stone-500">No tools in this category yet.</p>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {tools.map((tool) => (
            <li key={tool._id} className="card flex flex-col gap-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-semibold">{tool.name}</h3>
                  <p className="text-xs text-stone-500">
                    {CATEGORIES[tool.category]} · {CONDITIONS[tool.condition]} condition · by {tool.ownerName}
                    {tool.ownerTrusted && <span className="badge ml-1 bg-emerald-100 text-emerald-800">Trusted Lender</span>}
                  </p>
                </div>
                {tool.availableNow ? (
                  <span className="badge bg-emerald-100 text-emerald-800">Available</span>
                ) : (
                  <span className="badge bg-amber-100 text-amber-800">Out until {tool.onLoanUntil}</span>
                )}
              </div>
              {tool.description && <p className="text-sm text-stone-700">{tool.description}</p>}
              {tool.bookedRanges.length > 0 && (
                <p className="text-xs text-stone-500">
                  Booked: {tool.bookedRanges.map((r) => `${r.startDate} → ${r.endDate}`).join(", ")}
                </p>
              )}
              {tool.isMine ? (
                <p className="text-xs italic text-stone-500">This is your listing.</p>
              ) : (
                <BorrowForm toolId={tool._id} />
              )}
              {isAdmin && (
                <button
                  className="btn btn-danger self-start"
                  onClick={() => {
                    if (confirm(`Remove "${tool.name}" for everyone?`)) {
                      adminRemove({ toolId: tool._id }).catch((e) => alert(errorMessage(e)));
                    }
                  }}
                >
                  Remove listing (admin)
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function BorrowForm({ toolId }: { toolId: Id<"tools"> }) {
  const request = useMutation(api.loans.request);
  const [open, setOpen] = useState(false);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  if (!open) {
    return (
      <button className="btn btn-ghost self-start" onClick={() => setOpen(true)}>
        Request to borrow
      </button>
    );
  }

  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setMessage(null);
        try {
          await request({ toolId, startDate, endDate });
          setMessage("Request sent!");
          setStartDate("");
          setEndDate("");
        } catch (error) {
          setMessage(errorMessage(error));
        }
      }}
    >
      <label className="text-xs text-stone-600">
        From
        <input type="date" className="input" required value={startDate} onChange={(e) => setStartDate(e.target.value)} />
      </label>
      <label className="text-xs text-stone-600">
        To
        <input type="date" className="input" required value={endDate} onChange={(e) => setEndDate(e.target.value)} />
      </label>
      <button className="btn btn-primary" type="submit">
        Send request
      </button>
      <button className="btn btn-ghost" type="button" onClick={() => setOpen(false)}>
        Close
      </button>
      {message && <p className="w-full text-sm text-stone-700">{message}</p>}
    </form>
  );
}
